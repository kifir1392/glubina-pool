// Общие помощники форм заявки.

export type LeadFieldErrors = { phone?: string; consent?: string; name?: string; message?: string };
export type LeadSubmitState = "idle" | "sending" | "success" | "error";
type LeadResponse = { success?: boolean; message?: string };

function trimLeadText(value: FormDataEntryValue | null): string {
  // PHP trim() removes only these characters from the ends.
  return String(value ?? "").replace(/^[ \t\n\r\v\0]+|[ \t\n\r\v\0]+$/g, "");
}

function leadByteLength(value: string): number {
  // Multipart submission encodes embedded line breaks as CRLF.
  return new TextEncoder().encode(value.replace(/\r\n|\r|\n/g, "\r\n")).length;
}

export function validateLead(data: FormData): LeadFieldErrors {
  const errors: LeadFieldErrors = {};
  const name = trimLeadText(data.get("name"));
  const message = trimLeadText(data.get("message"));
  const phone = String(data.get("phone") ?? "").replace(/\D/g, "");
  if (name.trim() === "") errors.name = "Укажите имя.";
  else if (leadByteLength(name) > 300) errors.name = "Имя слишком длинное. Максимум — 300 байт.";
  if (!/^7\d{10}$/.test(phone)) errors.phone = "Введите номер полностью: +7 и 10 цифр.";
  if (data.get("consent") !== "1") errors.consent = "Отметьте согласие на обработку персональных данных.";
  if (leadByteLength(message) > 6000) errors.message = "Сообщение слишком длинное. Максимум — 6 000 байт.";
  return errors;
}

export function formatCalculatorLead({ length, width, area, heat, disinfection, autoBw, totalRounded }: {
  length: number;
  width: number;
  area: number;
  heat: boolean;
  disinfection: boolean;
  autoBw: boolean;
  totalRounded: number;
}) {
  return `Расчёт с калькулятора: ${length}×${width} м (${area} м²), ` +
    `подогрев: ${heat ? "да" : "нет"}, ` +
    `автоматическое обеззараживание: ${disinfection ? "да" : "нет"}, ` +
    `автоматическая промывка фильтра: ${autoBw ? "да" : "нет"}. ` +
    `Ориентир под ключ: ≈ ${totalRounded.toLocaleString("ru-RU")} ₽ (скидка −20% на монтаж учтена).`;
}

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
// У скрытого поля нет defaultValue в JSX: React иначе перезапишет метку при ререндере.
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

async function submitLead(formData: FormData): Promise<LeadResponse> {
  if (isLocalRun()) return { success: true };

  const response = await fetch("/send-form.php", { method: "POST", body: formData });
  return response.json();
}

export async function runLeadSubmission({
  state, prepare, onSuccess, onError, transport = submitLead,
}: {
  state: LeadSubmitState;
  prepare: () => FormData | undefined;
  onSuccess: () => void;
  onError: (message: string) => void;
  transport?: (data: FormData) => Promise<LeadResponse>;
}) {
  if (state === "sending") return;
  const data = prepare();
  if (!data) return;

  try {
    const result = await transport(data);
    if (result.success) onSuccess();
    else onError(result.message || "Не удалось отправить заявку.");
  } catch {
    onError("Ошибка соединения. Попробуйте позже или позвоните нам.");
  }
}

export function trackGoal(goal: string) {
  if (isLocalRun()) return;

  const w = window as unknown as { ym?: (...args: unknown[]) => void };
  if (typeof w.ym === "function") w.ym(114646906, "reachGoal", goal);
}

// Метки и источник перехода берутся при отправке заявки.
export function buildLeadData(fields: FormData, search: string, referrer: string, message?: string): FormData {
  const data = new FormData();
  for (const [key, value] of fields) data.append(key, value);
  if (message !== undefined) data.set("message", message);

  const params = new URLSearchParams(search);
  for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
    const value = params.get(key);
    if (value) data.set(key, value.slice(0, 200));
  }
  if (referrer) data.set("referrer", referrer.slice(0, 500));
  return data;
}
