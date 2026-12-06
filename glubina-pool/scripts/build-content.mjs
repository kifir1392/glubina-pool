// Сканирует content/portfolio и content/reviews, сжимает фото в public/content
// и генерирует app/content.generated.ts для каруселей на сайте.
// Запускается автоматически перед npm run dev / npm run build (predev/prebuild).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTENT = path.join(ROOT, "content");
const PUBLIC_OUT = path.join(ROOT, "public", "content");
const GEN_FILE = path.join(ROOT, "app", "content.generated.ts");

let sharp = null;
try {
  sharp = (await import("sharp")).default;
} catch {
  console.log("ВНИМАНИЕ: sharp недоступен — фото копируются без сжатия.");
}

const IMG_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".tif", ".tiff"]);

const TRANSLIT = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

function slugify(name, used) {
  let s = name.toLowerCase().split("").map((ch) => TRANSLIT[ch] ?? ch).join("");
  s = s.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";
  let slug = s;
  let i = 2;
  while (used.has(slug)) slug = `${s}-${i++}`;
  used.add(slug);
  return slug;
}

function listDirs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, "ru"));
}

function parseText(folder, fallbackTitle) {
  const txts = fs
    .readdirSync(folder)
    .filter((f) => f.toLowerCase().endsWith(".txt"))
    .sort((a, b) => a.localeCompare(b, "ru"));
  const file = txts.find((f) => f.toLowerCase() === "text.txt") ?? txts[0];
  let title = fallbackTitle;
  let location = "";
  let text = [];
  if (file) {
    const raw = fs.readFileSync(path.join(folder, file), "utf8").replace(/^\uFEFF/, "");
    const lines = raw.split(/\r?\n/);
    const first = (lines.shift() ?? "").trim();
    if (first) title = first;
    const rest = lines.join("\n");
    const blocks = rest.split(/\n[ \t]*\n/);
    for (const block of blocks) {
      const cleaned = block
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of cleaned) {
        const m = line.match(/^(место|город)\s*:\s*(.+)$/i);
        if (m) location = m[2].trim();
      }
      const paragraph = cleaned
        .filter((l) => !/^(место|город)\s*:/i.test(l))
        .join(" ");
      if (paragraph) text.push(paragraph);
    }
  }
  return { title, location, text };
}

function collectPhotos(folder) {
  const photosDir = path.join(folder, "photos");
  const files = [];
  const scan = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, "ru"))) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isFile() && IMG_EXT.has(path.extname(f).toLowerCase())) {
        files.push(full);
      }
    }
  };
  scan(photosDir);
  scan(folder);
  return files;
}

async function processKind(kind) {
  const srcDir = path.join(CONTENT, kind);
  const outDir = path.join(PUBLIC_OUT, kind);
  const used = new Set();
  const items = [];
  let photoCount = 0;
  for (const name of listDirs(srcDir)) {
    const folder = path.join(srcDir, name);
    const slug = slugify(name, used);
    const { title, location, text } = parseText(folder, name);
    const photos = collectPhotos(folder);
    const urls = [];
    if (photos.length > 0) {
      fs.mkdirSync(path.join(outDir, slug), { recursive: true });
    }
    for (let i = 0; i < photos.length; i++) {
      const src = photos[i];
      const base = String(i + 1).padStart(2, "0");
      let outName = `${base}.jpg`;
      const dest = path.join(outDir, slug, outName);
      let ok = false;
      if (sharp) {
        try {
          await sharp(src)
            .rotate()
            .resize({ width: 1600, withoutEnlargement: true })
            .jpeg({ quality: 82 })
            .toFile(dest);
          ok = true;
        } catch (e) {
          console.log(`  не удалось сжать ${path.basename(src)} (${e.message}) — копирую как есть`);
        }
      }
      if (!ok) {
        outName = `${base}${path.extname(src).toLowerCase()}`;
        fs.copyFileSync(src, path.join(outDir, slug, outName));
      }
      urls.push(`/content/${kind}/${slug}/${outName}`);
      photoCount++;
    }
    items.push({ slug, title, location, text, photos: urls });
  }
  return { items, photoCount };
}

fs.rmSync(PUBLIC_OUT, { recursive: true, force: true });
fs.mkdirSync(PUBLIC_OUT, { recursive: true });

const portfolio = await processKind("portfolio");
const reviews = await processKind("reviews");

const header = `// АВТОГЕНЕРАЦИЯ scripts/build-content.mjs — не редактировать вручную.
// Источник: папки content/portfolio и content/reviews.

export type ContentItem = {
  slug: string;
  title: string;
  location: string;
  text: string[];
  photos: string[];
};

`;

fs.writeFileSync(
  GEN_FILE,
  header +
    `export const PORTFOLIO_ITEMS: ContentItem[] = ${JSON.stringify(portfolio.items, null, 2)};\n\n` +
    `export const REVIEW_ITEMS: ContentItem[] = ${JSON.stringify(reviews.items, null, 2)};\n`,
  "utf8"
);

console.log(
  `Контент собран: работ — ${portfolio.items.length} (фото: ${portfolio.photoCount}), ` +
    `отзывов — ${reviews.items.length} (фото: ${reviews.photoCount}).`
);
