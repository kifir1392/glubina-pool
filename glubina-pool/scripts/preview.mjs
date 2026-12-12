import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const origin = "http://127.0.0.1:4173";
const root = await realpath(fileURLToPath(new URL("../out/", import.meta.url))).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  console.error("Сначала соберите сайт: npm run build");
  process.exit(1);
});

const mime = {
  ".css": "text/css",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
};

const policy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

function isWithinRoot(file) {
  const name = relative(root, file);
  return !isAbsolute(name) && name !== ".." && !name.startsWith(".." + sep);
}

async function notFound(request, response) {
  response.writeHead(404, { "Content-Type": mime[".html"] });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  try {
    await pipeline(createReadStream(join(root, "404.html")), response);
  } catch {
    response.destroy();
  }
}

createServer(async (request, response) => {
  response.setHeader("Content-Security-Policy", policy);
  response.setHeader("X-Content-Type-Options", "nosniff");

  if (request.headers.host !== new URL(origin).host) {
    response.writeHead(400).end();
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }

  let url;
  let pathname;
  try {
    url = new URL(request.url, origin);
    pathname = decodeURIComponent(url.pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  let file = join(root, pathname);
  if (url.origin !== origin || !isWithinRoot(file) ||
      pathname.split(/[\\/]/).some((part) => part.startsWith("."))) {
    response.writeHead(404).end();
    return;
  }

  if (/^\/(?:404(?:\.html)?|_not-found)(?:\/index\.html|\/)?$/.test(pathname)) {
    await notFound(request, response);
    return;
  }

  try {
    const directory = (await stat(file)).isDirectory();
    if (directory) file = join(file, "index.html");
    file = await realpath(file);
    if (!isWithinRoot(file) || !(await stat(file)).isFile()) {
      await notFound(request, response);
      return;
    }
    if (directory ? !url.pathname.endsWith("/") : pathname.endsWith("/index.html")) {
      url.pathname = directory ? url.pathname + "/" : url.pathname.slice(0, url.pathname.lastIndexOf("/") + 1);
      response.writeHead(301, { Location: url.href }).end();
      return;
    }
    response.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream" });
    if (request.method === "HEAD") response.end();
    else await pipeline(createReadStream(file), response);
  } catch (error) {
    if (response.headersSent) response.destroy();
    else if (["ENOENT", "ENOTDIR"].includes(error.code)) await notFound(request, response);
    else response.writeHead(500).end();
  }
}).listen(4173, "127.0.0.1", () => console.log(`Локальный просмотр: ${origin}`));
