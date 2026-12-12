export const storageKey = "glubina.first.v1";
export const lifetime = 30 * 24 * 60 * 60 * 1000;
const keys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
export type Campaigns = Record<string, string[]>;

export function campaignList(input: unknown): Campaigns {
  const result: Campaigns = {};
  if (!input || typeof input !== "object") return result;
  for (const key of keys) {
    const values = Reflect.get(input, key);
    if (!Array.isArray(values)) continue;
    const pattern = key === "utm_term" ? /^[а-яёa-z]+(?: [а-яёa-z]+)*$/u : /^[a-z][a-z0-9_]{0,47}$/;
    result[key] = values.filter(value => typeof value === "string" && value.length <= 80 && pattern.test(value));
  }
  return result;
}

const hosts = new Set(["yandex.ru", "ya.ru", "google.com", "google.ru", "vk.com", "t.me", "max.ru", "dzen.ru", "mail.ru", "bing.com", "avito.ru"]);

export function safeReferrer(raw: string): string {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, "");
    return /^https?:$/.test(url.protocol) && hosts.has(host) ? url.protocol + "//" + host + "/" : "";
  } catch {
    return "";
  }
}

export function safeTags(params: URLSearchParams, campaigns: Campaigns) {
  const clean = new URLSearchParams();
  for (const key of keys) {
    const value = params.get(key);
    if (value && value.length <= 80 && campaigns[key]?.includes(value.toLowerCase())) {
      clean.set(key, value.toLowerCase());
    }
  }
  return clean;
}

function source(params: URLSearchParams, raw: string, landing: string, external: boolean, campaigns: Campaigns) {
  const tags = safeTags(params, campaigns);
  const referrer = safeReferrer(raw);
  const traffic = tags.size ? "tagged" : referrer || external ? "referral" : "direct";
  const fields: Record<string, string> = { landing, traffic, ...Object.fromEntries(tags) };
  if (referrer) fields.referrer = referrer;
  return fields;
}

export function firstTouch(storage: Storage, paths: string[], now: number, campaigns: Campaigns, entry?: URL, referrer = "") {
  const raw = storage.getItem(storageKey);
  if (raw) {
    try {
      const { time, fields } = JSON.parse(raw);
      if (Number.isSafeInteger(time) && time <= now && now - time < lifetime && paths.includes(fields.landing)) {
        return source(new URLSearchParams(fields), fields.referrer, fields.landing, fields.traffic === "referral", campaigns);
      }
    } catch { /* discard malformed records */ }
    storage.removeItem(storageKey);
  }
  if (!entry || !paths.includes(entry.pathname)) return;
  let external = false;
  try { external = new URL(referrer).origin !== entry.origin; } catch { /* direct */ }
  const fields = source(entry.searchParams, referrer, entry.pathname, external, campaigns);
  storage.setItem(storageKey, JSON.stringify({ time: now, fields }));
  return fields;
}
