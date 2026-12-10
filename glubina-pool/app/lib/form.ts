// Общие помощники форм: маска телефона, цели Метрики, UTM-метки.

// Маска телефона: всегда +7, клиент вводит только 10 цифр (8 заменяется на 7)
export function formatPhone(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("8")) d = "7" + d.slice(1);
  if (d.startsWith("7")) d = d.slice(1);
  d = d.slice(0, 10);
  let out = "+7";
  if (d.length > 0) out += " (" + d.slice(0, 3);
  if (d.length >= 3) out += ")";
  if (d.length > 3) out += " " + d.slice(3, 6);
  if (d.length > 6) out += "-" + d.slice(6, 8);
  if (d.length > 8) out += "-" + d.slice(8, 10);
  return out;
}

// Метка времени для антиспама: вынесена из компонентов, чтобы не вызывать
// Date.now() в render-области (правило react-hooks/purity)
export function setTs(input: HTMLInputElement | null) {
  if (input) input.value = String(Date.now());
}

// Метка после успешной отправки: «3 секунды назад». Повторная заявка сразу
// после успеха не должна попадать под антиспам-правило «быстрее 2 секунд» —
// иначе теряется реальный лид (клиент пересчитал смету и отправил снова).
export function resetTs(input: HTMLInputElement | null) {
  if (input) input.value = String(Date.now() - 3000);
}

function isLocalRun() {
  return process.env.NODE_ENV === "development" || window.location.hostname === "127.0.0.1";
}

export async function submitLead(formData: FormData): Promise<{ success?: boolean; message?: string }> {
  if (isLocalRun()) return { success: true };

  const response = await fetch("/send-form.php", { method: "POST", body: formData });
  return response.json();
}

export function trackGoal(goal: string) {
  if (isLocalRun()) return;

  const w = window as unknown as { ym?: (...args: unknown[]) => void };
  if (typeof w.ym === "function") w.ym(114646906, "reachGoal", goal);
}

// UTM-метки и источник перехода — в скрытые поля формы, чтобы знать, откуда лид
export function collectUtm(): Record<string, string> {
  const params = new URLSearchParams(window.location.search);
  const collected: Record<string, string> = {};
  for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
    const value = params.get(key);
    if (value) collected[key] = value.slice(0, 200);
  }
  if (document.referrer) collected.referrer = document.referrer.slice(0, 500);
  return collected;
}
