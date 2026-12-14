"use client";

import { installationOffer } from "../lib/promotion.mjs";
import ContactActions from "../components/ContactActions";
import CookieNotice from "../components/CookieNotice";
import { attribution, trackGoal } from "../lib/analytics";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import SiteHeader from "../components/SiteHeader";
import SiteFooter from "../components/SiteFooter";
import { calculatePoolCost } from "../lib/calculator";
import {
  buildLeadData, formatCalculatorLead, formatPhone, resetTs, runLeadSubmission, setTs, validateLead, type LeadFieldErrors,
} from "../lib/form";

function money(n: number): string {
  return n.toLocaleString("ru-RU");
}

export default function CalculatorPage() {
  const [length, setLength] = useState(6);
  const [width, setWidth] = useState(3);
  const [heat, setHeat] = useState(false);
  const [autoCl, setAutoCl] = useState(false);
  const [autoBw, setAutoBw] = useState(false);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("+7");
  const [consent, setConsent] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<LeadFieldErrors>({});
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

  const { area, size, disinfection, discount, installTotal, equipTotal, totalRounded } =
    calculatePoolCost({ length, width, heat, autoCl, autoBw });

  const interacted = useRef(false);
  const completed = useRef(false);
  useEffect(() => {
    if (interacted.current && !completed.current) {
      completed.current = true;
      trackGoal("calc_complete");
    }
  }, [length, width, heat, autoCl, autoBw]);

  const toggleBackwash = () => {
    const next = !autoBw;
    setAutoBw(next);
    if (next) setAutoCl(true);
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    await runLeadSubmission({
      form,
      state: submitState,
      onAttempt: () => trackGoal("form_submit", { form: "calculator" }),
      onConversion: () => trackGoal("calc_lead"),
      prepare: () => {
        const fields = new FormData(form);
        const message = formatCalculatorLead({ length, width, area, heat, disinfection, autoBw, totalRounded });
        const data = buildLeadData(fields, attribution(), message);
        const errors = validateLead(data);
        setFieldErrors(errors);
        if (Object.keys(errors).length > 0) return;
        if (successTimer.current !== null) {
          window.clearTimeout(successTimer.current);
          successTimer.current = null;
        }
        setSubmitState("sending");
        setSubmitError("");
        return data;
      },
      onSuccess: () => {
        setSubmitState("success");
        formStarted.current = false;
        setName("");
        setPhone("+7");
        setConsent(false);
        // «3 секунды назад»: повторная заявка с новым расчётом не должна
        // попадать под антиспам-правило «быстрее 2 секунд»
        resetTs(tsRef.current);
        successTimer.current = window.setTimeout(() => setSubmitState("idle"), 10000);
      },
      onError: (message) => {
        trackGoal("form_error", { form: "calculator" });
        setSubmitState("error");
        setSubmitError(message);
      },
    });
  };

  return (
    <>
      <SiteHeader />

      <main className="service-hero">
        <div className="service-hero-inner">
          <span className="section-label">Калькулятор</span>
          <h1 className="service-hero-title">Стоимость бассейна под ключ</h1>
          <p className="service-hero-subtitle">
            Укажите размер и опции — покажем примерную стоимость под ключ: чаша, стройка,
            оборудование, закладные и монтаж.{installationOffer.label && ` ${installationOffer.label}.`}
          </p>
          <div className="service-hero-buttons">
            <ContactActions form="#calc-form" />
          </div>
        </div>
        <CookieNotice />
      </main>

      <section className="service-section">
        <div className="service-section-inner">
          <div className="calc-grid">
            <div className="calc-controls" onChangeCapture={() => {
              if (!interacted.current) {
                interacted.current = true;
                trackGoal("calc_start");
              }
            }}>
              <div className="calc-field">
                <div className="calc-field-head">
                  <span className="calc-label">Длина бассейна</span>
                  <span className="calc-value">{length} м</span>
                </div>
                <input
                  type="range"
                  className="calc-range"
                  min={3}
                  max={12}
                  step={0.5}
                  value={length}
                  onChange={(e) => setLength(Number(e.target.value))}
                  aria-label="Длина бассейна, метров"
                />
              </div>

              <div className="calc-field">
                <div className="calc-field-head">
                  <span className="calc-label">Ширина бассейна</span>
                  <span className="calc-value">{width} м</span>
                </div>
                <input
                  type="range"
                  className="calc-range"
                  min={2}
                  max={4.5}
                  step={0.5}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                  aria-label="Ширина бассейна, метров"
                />
                <p className="calc-hint">Зеркало воды: {area} м²</p>
              </div>

              <div className="calc-field">
                <span className="calc-label">Опции</span>
                <div className="calc-options calc-options-single">
                  <label className={`calc-option${heat ? " active" : ""}`}>
                    <input type="checkbox" checked={heat} onChange={() => setHeat(!heat)} />
                    <span className="calc-option-text">
                      <strong>Подогрев воды</strong>
                      <span>комфортная температура с апреля по октябрь</span>
                    </span>
                  </label>
                  <label className={`calc-option${disinfection ? " active" : ""}${autoBw ? " disabled" : ""}`}>
                    <input
                      type="checkbox"
                      checked={disinfection}
                      disabled={autoBw}
                      onChange={() => setAutoCl(!autoCl)}
                    />
                    <span className="calc-option-text">
                      <strong>Автоматическое обеззараживание</strong>
                      <span>
                        {autoBw
                          ? "уже входит в станцию промывки"
                          : "химия дозируется автоматически, без рутины"}
                      </span>
                    </span>
                  </label>
                  <label className={`calc-option${autoBw ? " active" : ""}`}>
                    <input type="checkbox" checked={autoBw} onChange={toggleBackwash} />
                    <span className="calc-option-text">
                      <strong>Автоматическая промывка фильтра</strong>
                      <span>фильтр промывается сам по расписанию</span>
                    </span>
                  </label>
                </div>
                <p className="calc-hint">
                  В базовый комплект уже входят: фильтрационная установка, 1 скиммер,
                  2 форсунки, 1 фонарь, трубная обвязка и стартовый набор химии.
                </p>
              </div>
            </div>

            <div className="calc-side">
              <div className="calc-result" aria-live="polite">
                <span className="calc-label">Примерная стоимость под ключ</span>
                <div className="calc-price">
                  ≈ {money(totalRounded)} <span className="calc-currency">₽</span>
                </div>
                {discount > 0 && (
                  <div className="calc-promo">
                    {installationOffer.label} · выгода {money(discount)} ₽
                  </div>
                )}
                <div className="calc-result-row">
                  <span>Чаша бассейна</span>
                  <strong>{money(size.bowl)} ₽</strong>
                </div>
                <div className="calc-result-row">
                  <span>Строительные работы</span>
                  <strong>{money(size.build)} ₽</strong>
                </div>
                <div className="calc-result-row">
                  <span>Оборудование и закладные</span>
                  <strong>{money(equipTotal)} ₽</strong>
                </div>
                <div className="calc-result-row">
                  <span>Монтажные работы{installationOffer.lineSuffix}</span>
                  <strong>{money(installTotal)} ₽</strong>
                </div>
                <div className="calc-result-row">
                  <span>Срок строительства</span>
                  <strong>от 10 дней</strong>
                </div>
                <p className="calc-disclaimer">
                  Расчёт под ключ: чаша, стройка, оборудование, закладные, монтаж и пуско-наладка.
                  Это предварительный ориентир (±10–15%), не оферта. Грунт, подъезд техники и логистика
                  могут изменить цену. Выезд по Краснодару бесплатный. Стоимость выезда по краю согласуем индивидуально.
                </p>
              </div>

              <form id="calc-form"
                className="contact-form ym-hide-content ym-disable-submit ym-disable-clickmap ym-disable-keys calc-form"
                onSubmit={onSubmit}
                onInput={(event) => {
                  if ((event.target as HTMLInputElement).name === "website") return;
                  if (!formStarted.current) {
                    formStarted.current = true;
                    trackGoal("form_start", { form: "calculator" });
                  }
                }}
              >
                <div className="form-hp" aria-hidden="true">
                  <label htmlFor="calc-website">Сайт</label>
                  <input className="ym-disable-keys" type="text" id="calc-website" name="website" tabIndex={-1} autoComplete="off" />
                </div>
                <input className="ym-disable-keys" type="hidden" name="ts" ref={tsRef} />
                <h2 className="calc-form-title">Получить точную смету</h2>
                <p className="calc-form-note">
                  Пришлём расчёт по вашей конфигурации и ответим на вопросы. Без спама.
                </p>
                <div className="form-group">
                  <label className="form-label" htmlFor="calc-name">Ваше имя</label>
                  <input
                    className={`ym-disable-keys form-input${fieldErrors.name ? " invalid" : ""}`}
                    type="text"
                    id="calc-name"
                    name="name"
                    placeholder="Как к вам обращаться"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                    aria-invalid={fieldErrors.name ? true : undefined}
                    aria-describedby={fieldErrors.name ? "calc-name-error" : undefined}
                    required
                  />
                  {fieldErrors.name && <span id="calc-name-error" className="field-error" role="alert">{fieldErrors.name}</span>}
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="calc-phone">Телефон</label>
                  <input
                    className={`ym-disable-keys form-input${fieldErrors.phone ? " invalid" : ""}`}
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
                    className="ym-disable-keys"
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
                {fieldErrors.message && <span className="field-error" role="alert">{fieldErrors.message}</span>}
                <button type="submit" className="form-submit" disabled={submitState === "sending"}>
                  {submitState === "sending" ? "Отправка…" : "Оставить заявку"}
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
          <h2>Пока не определились с размером?</h2>
          <p>На бесплатной консультации обсудим участок и бюджет. Заявку можно оставить без расчёта.</p>
          <div className="service-cta-buttons">
            <ContactActions />
          </div>
          <div className="service-links related-links">
            <Link className="service-link" href="/services/stroitelstvo/">Строительство под ключ</Link>
            <Link className="service-link" href="/#portfolio">Примеры работ</Link>
            <a className="service-link" href="tel:+79189332053">+7 (918) 933-20-53</a>
          </div>
        </div>
      </section>

      <SiteFooter />
    </>
  );
}
