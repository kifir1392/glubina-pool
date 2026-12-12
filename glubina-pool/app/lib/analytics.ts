import { readChoice } from "./consent";
import { campaignList, type Campaigns, firstTouch, safeReferrer, safeTags, storageKey } from "./attribution";

type Form = "home" | "calculator";
type EventArgs =
  | [goal: "lead" | "calc_lead" | "phone_click" | "calc_start" | "calc_complete"]
  | [goal: "messenger", params: { channel: "wa" | "tg" | "max" }]
  | [goal: "form_start" | "form_submit" | "form_error", params: { form: Form }];

declare global {
  interface Window {
    ym?: (...args: unknown[]) => void;
  }
}

const counter = 114646906;
let routes: string[] = [];
let previous = "";
let active = false;
let campaigns: Campaigns = {};
let loading: Promise<Campaigns> | undefined;
const deferredGoals: EventArgs[] = [];
let pendingQueue: IArguments[] | undefined;

async function loadCampaigns() {
  try {
    const response = await fetch("/campaigns.json", {
      cache: "no-store", referrerPolicy: "no-referrer", redirect: "error", signal: AbortSignal.timeout(2500),
    });
    if (response.ok) {
      const data = await response.arrayBuffer();
      if (data.byteLength <= 65536) return campaignList(JSON.parse(new TextDecoder().decode(data)));
    }
  } catch { /* No campaign values are trusted without a valid local dictionary. */ }
  return {};
}

function allowed() {
  return process.env.NODE_ENV === "production" && location.origin === "https://glubina-pool.ru" &&
    readChoice() === "accepted";
}

function send(...args: unknown[]) {
  try { window.ym?.(counter, ...args); } catch { /* Analytics must not interrupt a lead. */ }
}

function init() {
  if (!window.ym) {
    const queue = Object.assign(function () {
      // The tag consumes the queue in the format of the standard loader.
      // eslint-disable-next-line prefer-rest-params
      queue.a.push(arguments);
    }, { a: [] as IArguments[], l: Date.now() });
    pendingQueue = queue.a;
    window.ym = queue;
    const script = document.createElement("script");
    script.onload = () => { pendingQueue = undefined; };
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.src = "https://mc.yandex.ru/metrika/tag.js";
    document.head.append(script);
  }
  send("init", { defer: true, disableYtm: true, trackLinks: false, clickmap: true, accurateTrackBounce: true, webvisor: true });
  active = true;
}

export async function pageView(paths: string[]) {
  if (!allowed()) {
    loading = undefined;
    deferredGoals.length = 0;
    if (pendingQueue) pendingQueue.length = 0;
    else if (active) send("destruct");
    active = false;
    previous = "";
    try { localStorage.removeItem(storageKey); } catch { /* storage disabled */ }
    return;
  }
  routes = paths;
  const url = new URL(location.href);
  const path = url.pathname;
  if (!paths.includes(path)) return;
  const current = url.origin + path;
  if (!active) {
    const request = loading ??= loadCampaigns();
    const codes = await request;
    if (request !== loading || !allowed()) return;
    campaigns = codes;
  }
  if (previous === current) return;
  const hit = new URL(current);
  if (!active) {
    hit.search = safeTags(url.searchParams, campaigns).toString();
    try { firstTouch(localStorage, paths, Date.now(), campaigns, url, document.referrer); } catch { /* optional */ }
    init();
  }
  send("hit", hit.href, { referer: previous || safeReferrer(document.referrer) || url.origin + "/" });
  previous = current;
  for (const goal of deferredGoals.splice(0)) send("reachGoal", ...goal);
}

export function attribution() {
  if (!active || !allowed()) return;
  try { return firstTouch(localStorage, routes, Date.now(), campaigns); } catch { return; }
}

export function trackGoal(...args: EventArgs) {
  if (!allowed() || !routes.includes(location.pathname)) return;
  if (active) send("reachGoal", ...args);
  else if (loading) deferredGoals.push(args);
}

export function contactClick(event: MouseEvent) {
  const link = event.target instanceof Element && event.target.closest("a");
  if (!(link instanceof HTMLAnchorElement)) return;
  if (link.protocol === "tel:") trackGoal("phone_click");
  if (link.protocol !== "https:") return;
  const channel = link.hostname === "wa.me" ? "wa" : link.hostname === "t.me" ? "tg" :
    link.hostname === "max.ru" ? "max" : null;
  if (channel) trackGoal("messenger", { channel });
}
