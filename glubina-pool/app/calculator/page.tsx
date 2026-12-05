"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import SiteHeader from "../components/SiteHeader";
import SiteFooter from "../components/SiteFooter";
import { collectUtm, formatPhone, setTs, trackGoal } from "../lib/form";

/* Ценовые ориентиры. База — прайс сайта: «под ключ 4×2,5 м от 800 000 ₽»
   со стартовым набором оборудования, т.е. ~80 000 ₽/м² зеркала воды.
   Это предварительная вилка, не оферта: финальная смета — после выезда инженера. */
const BASE_PER_M2 = 80000;

const BOWLS = [
  { id: "concrete", label: "Бетонная чаша", desc: "Любая форма и размер, мозаика, infinity-edge", mult: 1, days: "45–90 дней" },
  { id: "composite", label: "Композитная чаша", desc: "Готовая заводская чаша, гелькоут, быстрый запуск", mult: 0.8, days: "от 10 дней" },
] as const;

const FINISHES = [
  { id: "film", label: "Плёнка ПВХ", mult: 1 },
  { id: "mosaic", label: "Мозаика", mult: 1.15 },
  { id: "premium", label: "Премиум-отделка", mult: 1.3 },
] as const;

const OPTIONS = [
  { id: "heat", label: "Подогрев (тепловой насос)", note: "сезон с апреля по октябрь", add: 180000 },
  { id: "counterflow", label: "Противоток", note: "плавание на месте, массаж струёй", add: 120000 },
  { id: "auto", label: "Автоматика химии", note: "дозирование pH и хлора без рутины", add: 90000 },
  { id: "overflow", label: "Переливная система", note: "зеркало воды вровень с бортом", mult: 0.25 },
] as const;

type BowlId = (typeof BOWLS)[number]["id"];
type FinishId = (typeof FINISHES)[number]["id"];

function round10k(n: number): number {
  return Math.round(n / 10000) * 10000;
}

function money(n: number): string {
  return n.toLocaleString("ru-RU");
}

export default function CalculatorPage() {
  const [length, setLength] = useState(6);
  const [width, setWidth] = useState(3);
  const [bowl, setBowl] = useState<BowlId>("concrete");
  const [finish, setFinish] = useState<FinishId>("film");
  const [options, setOptions] = useState<string[]>([]);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("+7");
  const [consent, setConsent] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ phone?: string; consent?: string; name?: string }>({});
  const [submitState, setSubmitState] = useState<"idle" | "sending" | "success" | "error">("idle");
  const [submitError, setSubmitError] = useState("");
  const tsRef = useRef<HTMLInputElement | null>(null);
  const formStarted = useRef(false);
  const successTimer = useRef<number | null>(null);

  useEffect(() => {
    setTs(tsRef.current);
    return () => {
      if (successTimer.current !== null) window.clearTimeout(successTimer.current);
    };
  }, []);

  // Композитные чаши — заводская линейка до 8 м; длиннее делаем бетон
  const maxLength = bowl === "composite" ? 8 : 12;
  const effectiveLength = Math.min(length, maxLength);
  const area = effectiveLength * width;

  const bowlData = BOWLS.find((b) => b.id === bowl)!;
  const finishMult = bowl === "composite" ? 1 : FINISHES.find((f) => f.id === finish)!.mult;
  const base = area * BASE_PER_M2 * bowlData.mult * finishMult;
  const optionsAdd = OPTIONS.filter((o) => options.includes(o.id)).reduce(
    (sum, o) => sum + ("add" in o ? o.add : base * o.mult),
    0
  );
  const total = base + optionsAdd;
  const low = round10k(total * 0.9);
  const high = round10k(total * 1.15);

  const toggleOption = (id: string) => {
    setOptions((prev) => (prev.includes(id) ? prev.filter((o) => o !== id) : [...prev, id]));
  };

  const configText = () => {
    const finishLabel = bowl === "composite" ? "гелькоут" : FINISHES.find((f) => f.id === finish)!.label;
    const optionLabels = OPTIONS.filter((o) => options.includes(o.id)).map((o) => o.label);
    return (
      `Расчёт с калькулятора: ${effectiveLength}×${width} м (${area} м²), ` +
      `${bowlData.label.toLowerCase()}, отделка: ${finishLabel.toLowerCase()}` +
      (optionLabels.length ? `, опции: ${optionLabels.join(", ").toLowerCase()}` : "") +
      `. Ориентир: ${money(low)}–${money(high)} ₽.`
    );
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitState === "sending") return;
    const errors: { phone?: string; consent?: string; name?: string } = {};
    if (name.trim() === "") errors.name = "Укажите имя.";
    if (phone.replace(/\D/g, "").length !== 11) errors.phone = "Введите номер полностью: +7 и 10 цифр.";
    if (!consent) errors.consent = "Отметьте согласие на обработку персональных данных.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    const form = e.currentTarget;
    setSubmitState("sending");
    setSubmitError("");
    const formData = new FormData(form);
    formData.set("message", configText());
    // UTM-метки и источник перехода читаем при отправке — чтобы знать, откуда лид
    for (const [key, value] of Object.entries(collectUtm())) {
      formData.set(key, value);
    }
    try {
      const response = await fetch("/send-form.php", { method: "POST", body: formData });
      const result = (await response.json()) as { success?: boolean; message?: string };
      if (result.success) {
        setSubmitState("success");
        trackGoal("calc_lead");
        setName("");
        setPhone("+7");
        setConsent(false);
        setTs(tsRef.current);
        if (successTimer.current !== null) window.clearTimeout(successTimer.current);
        successTimer.current = window.setTimeout(() => setSubmitState("idle"), 10000);
      } else {
        setSubmitState("error");
        setSubmitError(result.message || "Не удалось отправить заявку.");
      }
    } catch {
      setSubmitState("error");
      setSubmitError("Ошибка соединения. Попробуйте позже или позвоните нам.");
    }
  };

  return (
    <>
      <SiteHeader />

      <main className="service-hero">
        <div className="service-hero-inner">
          <span className="section-label">Калькулятор</span>
          <h1 className="service-hero-title">Стоимость бассейна под ключ</h1>
          <p className="service-hero-subtitle">
            Соберите конфигурацию — покажем ориентировочную вилку цены и сроки.
            Это предварительный расчёт, не оферта: точная смета — после выезда инженера.
          </p>
        </div>
      </main>

      <section className="service-section">
        <div className="service-section-inner">
          <div className="calc-grid">
            <div className="calc-controls">
              <div className="calc-field">
                <div className="calc-field-head">
                  <span className="calc-label">Длина чаши</span>
                  <span className="calc-value">{effectiveLength} м</span>
                </div>
                <input
                  type="range"
                  className="calc-range"
                  min={3}
                  max={maxLength}
                  step={0.5}
                  value={effectiveLength}
                  onChange={(e) => setLength(Number(e.target.value))}
                  aria-label="Длина чаши, метров"
                />
              </div>

              <div className="calc-field">
                <div className="calc-field-head">
                  <span className="calc-label">Ширина чаши</span>
                  <span className="calc-value">{width} м</span>
                </div>
                <input
                  type="range"
                  className="calc-range"
                  min={2}
                  max={5}
                  step={0.5}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                  aria-label="Ширина чаши, метров"
                />
                <p className="calc-hint">Зеркало воды: {area} м²</p>
              </div>

              <div className="calc-field">
                <span className="calc-label">Тип чаши</span>
                <div className="calc-choices">
                  {BOWLS.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className={`calc-choice${bowl === b.id ? " active" : ""}`}
                      aria-pressed={bowl === b.id}
                      onClick={() => setBowl(b.id)}
                    >
                      <strong>{b.label}</strong>
                      <span>{b.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="calc-field">
                <span className="calc-label">Отделка</span>
                {bowl === "composite" ? (
                  <p className="calc-hint">
                    Композитная чаша поставляется с заводским покрытием гелькоут — отделка включена.
                  </p>
                ) : (
                  <div className="calc-choices calc-choices-row">
                    {FINISHES.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`calc-choice${finish === f.id ? " active" : ""}`}
                        aria-pressed={finish === f.id}
                        onClick={() => setFinish(f.id)}
                      >
                        <strong>{f.label}</strong>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="calc-field">
                <span className="calc-label">Опции</span>
                <div className="calc-options">
                  {OPTIONS.map((o) => (
                    <label key={o.id} className={`calc-option${options.includes(o.id) ? " active" : ""}`}>
                      <input
                        type="checkbox"
                        checked={options.includes(o.id)}
                        onChange={() => toggleOption(o.id)}
                      />
                      <span className="calc-option-text">
                        <strong>{o.label}</strong>
                        <span>{o.note}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="calc-side">
              <div className="calc-result" aria-live="polite">
                <span className="calc-label">Ориентировочная стоимость</span>
                <div className="calc-price">
                  {money(low)} – {money(high)} <span className="calc-currency">₽</span>
                </div>
                <div className="calc-result-row">
                  <span>Срок строительства</span>
                  <strong>{bowlData.days}</strong>
                </div>
                <div className="calc-result-row">
                  <span>Конфигурация</span>
                  <strong>
                    {effectiveLength}×{width} м · {bowlData.label.toLowerCase()}
                    {bowl === "concrete" ? ` · ${FINISHES.find((f) => f.id === finish)!.label.toLowerCase()}` : ""}
                  </strong>
                </div>
                <p className="calc-disclaimer">
                  Предварительный ориентир со стартовым набором оборудования, не оферта.
                  Финальная смета зависит от геологии участка, логистики и состава работ —
                  считаем по пунктам после бесплатного выезда инженера по Краснодару.
                </p>
              </div>

              <form
                className="contact-form calc-form"
                onSubmit={onSubmit}
                onFocus={() => {
                  if (!formStarted.current) {
                    formStarted.current = true;
                    trackGoal("calc_start");
                  }
                }}
              >
                <div className="form-hp" aria-hidden="true">
                  <label htmlFor="calc-website">Сайт</label>
                  <input type="text" id="calc-website" name="website" tabIndex={-1} autoComplete="off" />
                </div>
                <input type="hidden" name="ts" defaultValue="" ref={tsRef} />
                <h2 className="calc-form-title">Получить точную смету</h2>
                <p className="calc-form-note">
                  Пришлём расчёт по вашей конфигурации и ответим на вопросы. Без спама.
                </p>
                <div className="form-group">
                  <label className="form-label" htmlFor="calc-name">Ваше имя</label>
                  <input
                    className={`form-input${fieldErrors.name ? " invalid" : ""}`}
                    type="text"
                    id="calc-name"
                    name="name"
                    placeholder="Как к вам обращаться"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                    required
                  />
                  {fieldErrors.name && <span className="field-error" role="alert">{fieldErrors.name}</span>}
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="calc-phone">Телефон</label>
                  <input
                    className={`form-input${fieldErrors.phone ? " invalid" : ""}`}
                    type="tel"
                    id="calc-phone"
                    name="phone"
                    placeholder="+7 (___) ___-__-__"
                    value={phone}
                    onChange={(e) => {
                      setPhone(formatPhone(e.target.value));
                      if (fieldErrors.phone) setFieldErrors((prev) => ({ ...prev, phone: undefined }));
                    }}
                    required
                  />
                  {fieldErrors.phone && <span className="field-error" role="alert">{fieldErrors.phone}</span>}
                </div>
                <label className="form-consent">
                  <input
                    type="checkbox"
                    name="consent"
                    value="1"
                    checked={consent}
                    onChange={(e) => {
                      setConsent(e.target.checked);
                      if (e.target.checked) setFieldErrors((prev) => ({ ...prev, consent: undefined }));
                    }}
                  />
                  <span>
                    Я согласен на{" "}
                    <Link href="/privacy/" target="_blank" rel="noopener noreferrer">обработку персональных данных</Link>
                  </span>
                </label>
                {fieldErrors.consent && <span className="field-error" role="alert">{fieldErrors.consent}</span>}
                <button type="submit" className="form-submit" disabled={submitState === "sending"}>
                  {submitState === "sending" ? "Отправка…" : "Получить точную смету"}
                </button>
                {submitState === "success" && (
                  <div className="form-status success" role="status">
                    Заявка отправлена! Свяжемся с вами в ближайшее время.
                  </div>
                )}
                {submitState === "error" && (
                  <div className="form-status error" role="alert">{submitError}</div>
                )}
              </form>
            </div>
          </div>
        </div>
      </section>

      <section className="service-cta">
        <div className="service-cta-inner">
          <h2>Хотите обсудить проект голосом?</h2>
          <p>Позвоните или напишите в мессенджер — инженер ответит на вопросы по участку и бюджету.</p>
          <div className="service-cta-buttons">
            <a href="tel:+79189332053" className="btn-primary">+7 (918) 933-20-53</a>
            <Link href="/#contacts" className="btn-secondary">Форма на сайте</Link>
          </div>
        </div>
      </section>

      <SiteFooter />
    </>
  );
}
