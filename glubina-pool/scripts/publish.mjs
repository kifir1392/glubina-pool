// Публикация сайта: node scripts/publish.mjs --publish-production
// 1) собирает сайт (npm run build, включая сборку контента из content/);
// 2) спрашивает подтверждение;
// 3) загружает out/ и server/*.php на хостинг по FTPS.
// Реквизиты читаются из выделенного JSON вне репозитория после подтверждения.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FTP_ROOT = "/www/glubina-pool.ru/";

function fail(msg) {
  console.error("\nОШИБКА: " + msg);
  process.exit(1);
}

if (process.argv.length !== 3 || process.argv[2] !== "--publish-production" || !process.stdin.isTTY) {
  fail("Для публикации запустите node scripts/publish.mjs --publish-production в интерактивном терминале.");
}

const credentialsPath = process.env.GLUBINA_PUBLISH_CONFIG;
const childEnv = { ...process.env };
delete childEnv.GLUBINA_PUBLISH_CONFIG;
delete childEnv.GLUBINA_SHARED;

function readCredentials() {
  try {
    if (!credentialsPath || !path.isAbsolute(credentialsPath)) throw new Error();
    const repository = fs.realpathSync(path.dirname(ROOT));
    const file = fs.realpathSync(credentialsPath);
    const relative = path.relative(repository, file);
    if (!relative || (!path.isAbsolute(relative) && !relative.startsWith(".." + path.sep))) {
      throw new Error();
    }
    const info = fs.statSync(file);
    if (!info.isFile() || info.size > 4096 ||
        (process.platform !== "win32" && (info.uid !== process.getuid() || (info.mode & 0o077)))) {
      throw new Error();
    }
    const { host, user, password } = JSON.parse(fs.readFileSync(file, "utf8"));
    const isPrintable = (value) => typeof value === "string" && value.length > 0 &&
      [...value].every((char) => char >= " " && char !== String.fromCharCode(127));
    if (typeof host !== "string" || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(host) ||
        !isPrintable(user) || user.includes(":") || !isPrintable(password)) {
      throw new Error();
    }
    return { host, user, password };
  } catch {
    fail("Требуется читаемый приватный JSON сайта вне репозитория (GLUBINA_PUBLISH_CONFIG).");
  }
}

function countItems(kind) {
  const dir = path.join(ROOT, "content", kind);
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith(".")).length;
}

console.log("=== Обновление сайта glubina-pool.ru ===");
console.log(`Работ в content/portfolio: ${countItems("portfolio")}, отзывов в content/reviews: ${countItems("reviews")}`);
console.log("\nСобираю сайт (npm run build)...\n");

const build = spawn("npm run build", { cwd: ROOT, stdio: "inherit", shell: true, env: childEnv });
const buildCode = await new Promise((resolve) => build.on("exit", resolve));
if (buildCode !== 0) fail("сборка не удалась — сайт НЕ загружен. Покажите вывод ассистенту.");

function walk(dir, base = "") {
  let res = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + "/" + e.name : e.name;
    const name = e.name.toLowerCase();
    if (name !== ".htaccess" && (name.startsWith(".") ||
        /^(?:private|secrets?|config|logs|leads)$/.test(name) ||
        /^(?:tg-config|telegram|publish-config|ftps-config)\./.test(name) ||
        /\.(?:pem|key|p12|pfx|log|php[0-9]*|phtml|phar)$/.test(name))) {
      fail("В экспорте обнаружен недопустимый файл или каталог.");
    }
    if (e.isDirectory()) res = res.concat(walk(path.join(dir, e.name), rel));
    else if (e.isFile()) res.push(rel);
    else fail("Экспорт содержит неподдерживаемый тип файла.");

  }
  return res;
}

const OUT = path.join(ROOT, "out");
const files = walk(OUT).map((rel) => ({
  local: path.join(OUT, rel.split("/").join(path.sep)),
  remote: FTP_ROOT + rel,
}));
const handler = path.join(ROOT, "server", "send-form.php");
if (!fs.lstatSync(handler).isFile()) fail("Обработчик форм должен быть обычным файлом.");
files.push({ local: handler, remote: FTP_ROOT + "send-form.php" });

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question(`\nЗагрузить ${files.length} файлов на glubina-pool.ru? [y/д — да]: `)).trim().toLowerCase();
rl.close();
if (!["y", "yes", "д", "да"].includes(answer)) {
  console.log("Отменено — сайт не изменён.");
  process.exit(0);
}

const { host, user, password } = readCredentials();

for (const { local } of files) {
  const contents = fs.readFileSync(local);
  if (/(?<![0-9])[0-9]{5,20}:[A-Za-z0-9_-]{25,100}|-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(contents.toString("latin1")) ||
      (password.length >= 12 && contents.includes(Buffer.from(password)))) {
    fail("В публикуемом файле обнаружен признак приватных реквизитов.");
  }
}

function upload(f) {
  return new Promise((resolve) => {
    const remote = f.remote.split("/").map(encodeURIComponent).join("/");
    const args = [
      "--disable", "--config", "-", "--silent", "--disable-epsv", "--ftp-create-dirs", "--ssl-reqd",
      "--connect-timeout", "30", "--max-time", "180", "--proto", "=ftp",
      "--upload-file", f.local, `ftp://${host}${remote}`,
    ];
    const curl = spawn(process.platform === "win32" ? "curl.exe" : "curl", args, {
      windowsHide: true, stdio: ["pipe", "ignore", "ignore"], env: childEnv,
    });
    curl.on("error", () => resolve(false));
    curl.on("close", (code) => resolve(code === 0));
    curl.stdin.on("error", () => resolve(false));
    const login = `${user}:${password}`.replace(/[\\"]/g, "\\$&");
    curl.stdin.end(`user = "${login}"\n`);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
console.log("\nЗагружаю файлы на хостинг...\n");
let done = 0;
let failed = [];
const queue = [...files];
async function worker() {
  while (queue.length) {
    const f = queue.shift();
    let uploaded = await upload(f);
    if (!uploaded) uploaded = await upload(f);
    done++;
    if (!uploaded) failed.push(f);
    if (done % 20 === 0 || done === files.length) console.log(`  загружено: ${done}/${files.length}`);
  }
}
await Promise.all([worker(), worker()]);

if (failed.length > 0) {
  console.log(`\nПовторяю ${failed.length} файлов, не прошедших с первого раза...`);
  const retry = failed;
  failed = [];
  for (const f of retry) {
    await sleep(2000);
    let uploaded = await upload(f);
    if (!uploaded) { await sleep(3000); uploaded = await upload(f); }
    if (!uploaded) failed.push(f);
  }
}

if (failed.length === 0) {
  console.log(`\nГОТОВО: сайт обновлён — https://glubina-pool.ru (${files.length} файлов).`);
  process.exit(0);
} else {
  console.log(`\nВНИМАНИЕ: ${failed.length} файлов не загружены. Запустите скрипт ещё раз или попросите ассистента.`);
  process.exit(1);
}
