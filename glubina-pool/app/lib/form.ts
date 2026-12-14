import { installationOffer } from "./promotion.mjs";
// Общие помощники форм заявки.

export type LeadFieldErrors = { phone?: string; consent?: string; name?: string; message?: string };
export type LeadSubmitState = "idle" | "sending" | "success" | "error";
type LeadResponse = { receipt?: string; success?: boolean; message?: string };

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
    `Ориентир под ключ: ≈ ${totalRounded.toLocaleString("ru-RU")} ₽${installationOffer.leadSuffix}.`;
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

  const response = await fetch("/send-form.php", { method: "POST", body: formData, referrerPolicy: "no-referrer" });
  const result = await response.json();
  if (!response.ok) return { success: false, message: result?.message };
  return result;
}

type Attempt = { id: string; contents: string };
const pending = new WeakSet<HTMLFormElement>();
const retries = new WeakMap<HTMLFormElement, Attempt>();

export async function runLeadSubmission({
  form, state, prepare, onAttempt, onConversion, onSuccess, onError, transport = submitLead,
}: {
  form: HTMLFormElement;
  state: LeadSubmitState;
  prepare: () => FormData | undefined;
  onAttempt: () => void;
  onConversion: () => void;
  onSuccess: () => void;
  onError: (message: string) => void;
  transport?: (data: FormData) => Promise<LeadResponse>;
}) {
  if (state === "sending" || pending.has(form)) return;
  pending.add(form);
  try {
    const data = prepare();
    if (!data) return;
    // A lost response can be retried. Never key a new, reset form by phone.
    const contents = JSON.stringify(["name", "phone", "message"].map(key => data.get(key)));
    const last = retries.get(form);
    const id = last?.contents === contents ? last.id : crypto.randomUUID?.();
    if (id) {
      retries.set(form, { contents, id });
      data.set("request_id", id);
    }
    onAttempt();
    const result = await transport(data);
    if (result.success === true) {
      retries.delete(form);
      if (id && result.receipt === id) onConversion();
      onSuccess();
    } else onError(result.message || "Не удалось отправить заявку.");
  } catch {
    onError("Ошибка соединения. Попробуйте позже или позвоните нам.");
  } finally {
    pending.delete(form);
  }
}

export function buildLeadData(fields: FormData, source?: Record<string, string>, message?: string): FormData {
  const data = new FormData();
  for (const [key, value] of fields) {
    if (["name", "phone", "message", "ts", "website", "consent"].includes(key)) data.append(key, value);
  }
  if (message !== undefined) data.set("message", message);
  if (source) {
    data.set("analytics_consent", "1");
    for (const [key, value] of Object.entries(source)) data.set(key, value);
  }
  return data;
}
