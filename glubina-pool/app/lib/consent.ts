export type Choice = "accepted" | "declined";
export const key = "glubina.analytics.v1";
const change = "glubina:consent";
let volatileChoice: Choice | null = null;

export function readChoice() {
  if (volatileChoice) return volatileChoice;
  try {
    const value = localStorage.getItem(key);
    return value === "accepted" || value === "declined" ? value : null;
  } catch { return null; }
}

export function choose(value: Choice) {
  try {
    localStorage.setItem(key, value);
    volatileChoice = null;
  } catch {
    volatileChoice = value;
  }
  window.dispatchEvent(new Event(change));
}

export function subscribe(refresh: () => void) {
  function sync(event: StorageEvent) {
    if (event.key === key || event.key === null) {
      volatileChoice = null;
      refresh();
    }
  }
  window.addEventListener(change, refresh);
  window.addEventListener("storage", sync);
  window.addEventListener("pageshow", refresh);
  return () => {
    window.removeEventListener(change, refresh);
    window.removeEventListener("storage", sync);
    window.removeEventListener("pageshow", refresh);
  };
}
