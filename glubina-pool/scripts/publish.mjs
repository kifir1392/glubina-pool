// Публикация сайта: node scripts/publish.mjs --publish-production
// 1) собирает сайт (npm run build, включая сборку контента из content/);
// 2) спрашивает подтверждение;
// 3) загружает out/ и server/*.php на хостинг по FTPS.
// Реквизиты FTP читаются из config.py генератора КП — в этом файле секретов нет.
import fs from "node:fs";
import path from "node:path";
import { execFile, spawn, spawnSync } from "node:child_process";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG = "F:\\Генератор_КП\\config.py";
const FTP_ROOT = "/www/glubina-pool.ru/";

function fail(msg) {
  console.error("\nОШИБКА: " + msg);
  process.exit(1);
}

if (process.argv.length !== 3 || process.argv[2] !== "--publish-production" || !process.stdin.isTTY) {
  fail("Для публикации запустите node scripts/publish.mjs --publish-production в интерактивном терминале.");
}

if (!fs.existsSync(CONFIG)) {
  fail(`не найден файл с FTP-реквизитами: ${CONFIG}`);
}
const cfg = fs.readFileSync(CONFIG, "utf8");
const host = cfg.match(/FTP_HOST\s*=\s*"([^"]+)"/)?.[1];
const user = cfg.match(/FTP_USER\s*=\s*"([^"]+)"/)?.[1];
const pass = cfg.match(/FTP_PASS\s*=\s*"([^"]+)"/)?.[1];
if (!host || !user || !pass) fail("в config.py не найдены FTP_HOST / FTP_USER / FTP_PASS");

function countItems(kind) {
  const dir = path.join(ROOT, "content", kind);
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith(".")).length;
}

console.log("=== Обновление сайта glubina-pool.ru ===");
console.log(`Работ в content/portfolio: ${countItems("portfolio")}, отзывов в content/reviews: ${countItems("reviews")}`);
console.log("\nСобираю сайт (npm run build)...\n");

const build = spawn("npm run build", { cwd: ROOT, stdio: "inherit", shell: true });
const buildCode = await new Promise((resolve) => build.on("exit", resolve));
if (buildCode !== 0) fail("сборка не удалась — сайт НЕ загружен. Покажите вывод ассистенту.");

function walk(dir, base = "") {
  let res = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + "/" + e.name : e.name;
    if (e.isDirectory()) res = res.concat(walk(path.join(dir, e.name), rel));
    else res.push(rel);
  }
  return res;
}

const OUT = path.join(ROOT, "out");
const files = walk(OUT).map((rel) => ({
  local: path.join(OUT, rel.split("/").join(path.sep)),
  remote: FTP_ROOT + rel,
}));
for (const php of ["send-form.php", "tg-config.php"]) {
  const local = path.join(ROOT, "server", php);
  if (fs.existsSync(local)) files.push({ local, remote: FTP_ROOT + php });
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question(`\nЗагрузить ${files.length} файлов на glubina-pool.ru? [y/д — да]: `)).trim().toLowerCase();
rl.close();
if (!["y", "yes", "д", "да"].includes(answer)) {
  console.log("Отменено — сайт не изменён.");
  process.exit(0);
}

function upload(f) {
  return new Promise((resolve) => {
    const args = [
      "-s", "-S", "--disable-epsv", "--ftp-create-dirs", "--ssl-reqd", "-k",
      "--connect-timeout", "30", "--max-time", "180",
      "--user", `${user}:${pass}`,
      "-T", f.local,
      `ftp://${host}${f.remote}`,
    ];
    execFile("curl.exe", args, { windowsHide: true }, (err, _o, stderr) => {
      resolve(err ? String(stderr || err.message).trim() : null);
    });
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
    let err = await upload(f);
    if (err) err = await upload(f);
    done++;
    if (err) failed.push({ f, err });
    if (done % 20 === 0 || done === files.length) console.log(`  загружено: ${done}/${files.length}`);
  }
}
await Promise.all([worker(), worker()]);

if (failed.length > 0) {
  console.log(`\nПовторяю ${failed.length} файлов, не прошедших с первого раза...`);
  const retry = failed;
  failed = [];
  for (const { f } of retry) {
    await sleep(2000);
    let err = await upload(f);
    if (err) { await sleep(3000); err = await upload(f); }
    if (err) { failed.push({ f, err }); console.log(`  НЕ УДАЛОСЬ: ${f.remote} — ${err}`); }
  }
}

if (failed.length === 0) {
  console.log(`\nГОТОВО: сайт обновлён — https://glubina-pool.ru (${files.length} файлов).`);
  // Уведомляем поисковики об обновлённых страницах (Яндекс/Bing). Сбой не критичен.
  console.log("\nУведомляю поисковики (IndexNow)...");
  const ping = spawnSync("node", [path.join(ROOT, "scripts", "indexnow.mjs")], { stdio: "inherit" });
  if (ping.status !== 0) {
    console.log("IndexNow не сработал — поисковики найдут страницы через sitemap, это не критично.");
  }
  process.exit(0);
} else {
  console.log(`\nВНИМАНИЕ: ${failed.length} файлов не загружены. Запустите скрипт ещё раз или попросите ассистента.`);
  process.exit(1);
}
