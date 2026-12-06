"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import SiteHeader from "../components/SiteHeader";
import SiteFooter from "../components/SiteFooter";
import { collectUtm, formatPhone, resetTs, setTs, trackGoal } from "../lib/form";

/* Цены — из рабочих прайсов компании (декабрь 2026):
   чаша и стройка — прайс «Стоимость строительных работ»;
   оборудование, закладные и обвязка — розница прайсов поставщиков;
   монтаж — прайс «Услуги». Для каждого размера заранее посчитан комплект:
   фильтрационная установка по объёму, 1 скиммер, 2 форсунки, 1 фонарь
   с трансформатором, трубная обвязка, стартовая химия.
   Расчёт предварительный (±10–15%), не оферта. */

type SizePrice = {
  l: number;
  w: number;
  bowl: number;
  build: number;
  equip: number;
  install: number;
  heat: number;
  autoclean: number;
};

/* Строки соответствуют заводской линейке чаш (прайс стройбригады),
   сверху вниз: Гибралтар, Ла-Манш, Виктория 11, Венесуэла Элит/Комфорт,
   Майами, Виктория 9, Сальвадор, Борнео, Родос Элит/Комфорт, Венеция,
   Лагуна, Майорка 7, Виктория 7, Корфу, Касабланка, Майорка 6, Атланта,
   Гренада, Виктория 6, Майорка 5, Барселона, Меридиан, Морж 12, Гавана, Морж 2. */
const SIZES: SizePrice[] = [
  { l: 12.0, w: 4.35, bowl: 1618710, build: 750000, equip: 278821, install: 53000, heat: 280520, autoclean: 109900 },
  { l: 11.0, w: 4.1, bowl: 1201850, build: 650000, equip: 251658, install: 53000, heat: 201062, autoclean: 109900 },
  { l: 11.0, w: 3.6, bowl: 1345500, build: 600000, equip: 271576, install: 53000, heat: 201062, autoclean: 109900 },
  { l: 10.3, w: 4.25, bowl: 1556100, build: 550000, equip: 271576, install: 53000, heat: 201062, autoclean: 109900 },
  { l: 10.3, w: 3.95, bowl: 1060800, build: 550000, equip: 233380, install: 53000, heat: 201062, autoclean: 109900 },
  { l: 9.4, w: 4.1, bowl: 1096550, build: 550000, equip: 208714, install: 51000, heat: 182356, autoclean: 109900 },
  { l: 9.4, w: 3.6, bowl: 1214200, build: 500000, equip: 228368, install: 53000, heat: 182356, autoclean: 109900 },
  { l: 9.3, w: 4.25, bowl: 1118650, build: 500000, equip: 228368, install: 53000, heat: 182356, autoclean: 109900 },
  { l: 8.5, w: 3.6, bowl: 978900, build: 450000, equip: 226872, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 8.3, w: 4.25, bowl: 984100, build: 450000, equip: 188309, install: 51000, heat: 182356, autoclean: 109900 },
  { l: 8.3, w: 3.9, bowl: 924300, build: 450000, equip: 188416, install: 50500, heat: 159151, autoclean: 109900 },
  { l: 8.2, w: 4.0, bowl: 956150, build: 450000, equip: 226872, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 8.0, w: 2.8, bowl: 689000, build: 430000, equip: 184197, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 7.8, w: 3.4, bowl: 859950, build: 430000, equip: 188416, install: 50500, heat: 159151, autoclean: 109900 },
  { l: 7.7, w: 3.6, bowl: 904800, build: 430000, equip: 188416, install: 50500, heat: 159151, autoclean: 109900 },
  { l: 7.5, w: 3.6, bowl: 918450, build: 430000, equip: 188416, install: 50500, heat: 159151, autoclean: 109900 },
  { l: 7.3, w: 4.25, bowl: 904150, build: 400000, equip: 184197, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 6.4, w: 3.4, bowl: 696150, build: 400000, equip: 181320, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 6.5, w: 3.5, bowl: 671450, build: 400000, equip: 146454, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 6.4, w: 2.8, bowl: 525850, build: 400000, equip: 146454, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 6.0, w: 3.6, bowl: 803400, build: 400000, equip: 184197, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 5.05, w: 3.4, bowl: 564200, build: 400000, equip: 190684, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 5.1, w: 2.55, bowl: 455000, build: 350000, equip: 145576, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 4.05, w: 2.5, bowl: 374400, build: 320000, equip: 144658, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 3.0, w: 2.4, bowl: 255450, build: 250000, equip: 144658, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 2.9, w: 2.8, bowl: 183950, build: 200000, equip: 140938, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 1.7, w: 1.7, bowl: 167700, build: 200000, equip: 140938, install: 50500, heat: 124932, autoclean: 109900 },
];

const DOZ_STATION = 122500; // станция автоматического обеззараживания (дозирование pH/хлор)
const DOZBOX = 192000; // станция управления промывкой — дозирует химию тоже
const INSTALL_HEAT = 18125; // монтаж подогрева, прайс «Услуги»
const INSTALL_DOZ = 10500; // монтаж станции дозации
const INSTALL_DOZBOX = 26000; // монтаж станции DOZBOX 2
const PROMO_RATE = 0.2; // «Зимняя акция»: −20% на монтажные работы

function pickSize(l: number, w: number): SizePrice {
  let best = SIZES[0];
  let bestScore = Infinity;
  for (const s of SIZES) {
    const score = Math.abs(l - s.l) / s.l + Math.abs(w - s.w) / s.w;
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

function round10k(n: number): number {
  return Math.round(n / 10000) * 10000;
}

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

  const area = length * width;
  const size = pickSize(length, width);

  // Станция промывки уже дозирует химию — отдельная станция не нужна
  const disinfection = autoCl || autoBw;
  const heatEquip = heat ? size.heat : 0;
  const autoEquip = autoBw ? DOZBOX + size.autoclean : autoCl ? DOZ_STATION : 0;
  const installBase =
    size.install + (heat ? INSTALL_HEAT : 0) + (autoBw ? INSTALL_DOZBOX : autoCl ? INSTALL_DOZ : 0);
  const discount = Math.round(installBase * PROMO_RATE);
  const installTotal = installBase - discount;
  const equipTotal = size.equip + heatEquip + autoEquip;
  const total = size.bowl + size.build + equipTotal + installTotal;
  const totalRounded = round10k(total);

  const toggleBackwash = () => {
    const next = !autoBw;
    setAutoBw(next);
    if (next) setAutoCl(true);
  };

  const configText = () =>
    `Расчёт с калькулятора: ${length}×${width} м (${area} м²), ` +
    `подогрев: ${heat ? "да" : "нет"}, ` +
    `автоматическое обеззараживание: ${disinfection ? "да" : "нет"}, ` +
    `автоматическая промывка фильтра: ${autoBw ? "да" : "нет"}. ` +
    `Ориентир под ключ: ≈ ${money(totalRounded)} ₽ (скидка −20% на монтаж учтена).`;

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
        // «3 секунды назад»: повторная заявка с новым расчётом не должна
        // попадать под антиспам-правило «быстрее 2 секунд»
        resetTs(tsRef.current);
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
            Укажите размер и опции — покажем примерную стоимость под ключ: чаша, стройка,
            оборудование, закладные и монтаж. Зимняя акция: −20% на монтажные работы.
          </p>
        </div>
      </main>

      <section className="service-section">
        <div className="service-section-inner">
          <div className="calc-grid">
            <div className="calc-controls">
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
                <div className="calc-promo">
                  Зимняя акция: −20% на монтажные работы · выгода {money(discount)} ₽
                </div>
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
                  <span>Монтажные работы (−20%)</span>
                  <strong>{money(installTotal)} ₽</strong>
                </div>
                <div className="calc-result-row">
                  <span>Срок строительства</span>
                  <strong>от 10 дней</strong>
                </div>
                <p className="calc-disclaimer">
                  Расчёт под ключ: чаша, стройка, оборудование, закладные, монтаж и пуско-наладка.
                  Это предварительный ориентир (±10–15%), не оферта. Финальная смета — после
                  бесплатного выезда инженера по Краснодару: грунты, подъезд техники и логистика
                  могут изменить цену.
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
