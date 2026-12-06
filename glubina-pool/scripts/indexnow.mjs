// IndexNow: мгновенное уведомление поисковиков (Яндекс, Bing и др.) о страницах сайта.
// Google протокол не поддерживает — для него sitemap.xml + Search Console.
// Ключ протокола публичный: лежит в public/<key>.txt и отдаётся сайтом.
// Запуск: node scripts/indexnow.mjs [путь к sitemap.xml] (по умолчанию out/sitemap.xml).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "glubina-pool.ru";
const KEY = "9efe87851812b7262a3e1ecb261a9d37";

const sitemapPath = process.argv[2] || path.join(ROOT, "out", "sitemap.xml");
const xml = fs.readFileSync(sitemapPath, "utf8");
const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (urls.length === 0) {
  console.error("IndexNow: в sitemap нет URL");
  process.exit(1);
}

const payload = JSON.stringify({
  host: HOST,
  key: KEY,
  keyLocation: `https://${HOST}/${KEY}.txt`,
  urlList: urls,
});

const endpoints = ["https://api.indexnow.org/IndexNow", "https://yandex.com/indexnow"];
let ok = 0;
for (const ep of endpoints) {
  try {
    const res = await fetch(ep, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: payload,
    });
    console.log(`IndexNow ${ep}: HTTP ${res.status} (отправлено URL: ${urls.length})`);
    if (res.status === 200 || res.status === 202) ok++;
  } catch (e) {
    console.log(`IndexNow ${ep}: ошибка сети — ${e.message}`);
  }
}
process.exit(ok === 0 ? 1 : 0);
