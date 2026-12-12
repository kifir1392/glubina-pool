import CookieNotice from "../../components/CookieNotice";
import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "../../components/SiteHeader";
import SiteFooter from "../../components/SiteFooter";
import { serviceAreaText } from "../../lib/service-area";
import ServiceStructuredData from "../ServiceStructuredData";

const serviceName = "Строительство бассейнов под ключ";
const serviceDescription =
  "Полный цикл: от выезда на участок до пуско-наладки. Один подрядчик — одна ответственность. Гарантия до 5 лет.";
const url = "https://glubina-pool.ru/services/stroitelstvo/";

export const metadata: Metadata = {
  title: "Строительство бассейнов под ключ в Краснодаре — Глубина",
  description:
    "Полный цикл строительства бассейна: проектирование, земляные работы, устройство чаши, монтаж оборудования, пуско-наладка. Гарантия до 5 лет. Краснодар и Краснодарский край.",
  keywords: [
    "строительство бассейнов Краснодар",
    "бассейн под ключ",
    "монтаж бассейнов",
    "строительство бассейна цена",
    "бассейн на участке",
  ],
  alternates: {
    canonical: url,
  },
  openGraph: {
    title: "Строительство бассейнов под ключ в Краснодаре",
    description:
      "Полный цикл: от проекта до пуско-наладки. Гарантия до 5 лет. Точные расчёты, своя бригада.",
    url,
    type: "website",
    siteName: "Глубина",
    locale: "ru_RU",
    images: [
      {
        url: "/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "Глубина — строительство бассейнов под ключ в Краснодаре",
      },
    ],
  },
}; 

const stages = [
  {
    num: "01",
    title: "Выезд и обследование участка",
    desc: "Геодезия, уровни грунтовых вод, подъезд техники, расстояния до построек и коммуникаций. Фиксируем всё в техническом задании.",
  },
  {
    num: "02",
    title: "Проектирование и расчёты",
    desc: "Планировка чаши, гидравлический расчёт, подбор оборудования, 3D-визуализация. Вы видите будущий бассейн до начала работ.",
  },
  {
    num: "03",
    title: "Земляные работы",
    desc: "Разметка, котлован, вывоз грунта. Работаем аккуратно — сохраняем ландшафт и существующие постройки.",
  },
  {
    num: "04",
    title: "Устройство чаши",
    desc: "Подготовленное основание, установка чаши, усиление конструкции и контроль геометрии. Технология подбирается под проект и грунты участка.",
  },
  {
    num: "05",
    title: "Гидроизоляция и отделка",
    desc: "Обмазочная или проникающая гидроизоляция, мозаика или плёнка ПВХ — по проекту.",
  },
  {
    num: "06",
    title: "Монтаж инженерного оборудования",
    desc: "Насосы, фильтры, подогрев, автоматика, закладные элементы. Схемы обвязки — по расчёту, не «на глаз».",
  },
  {
    num: "07",
    title: "Пуско-наладка и сдача",
    desc: "Заполнение, настройка химии, инструктаж по эксплуатации. Подписываем акт и гарантийные обязательства.",
  },
];

const includes = [
  "Проект и рабочие чертежи",
  "Земляные работы и вывоз грунта",
  "Чаша бассейна",
  "Гидроизоляция",
  "Отделка (мозаика / плёнка ПВХ)",
  "Закладные элементы (скиммеры, форсунки, донный слив)",
  "Насос, фильтр, подогрев",
  "Система обеззараживания (хлор / активный кислород / УФ)",
  "Автоматика (опционально)",
  "Пуско-наладка и инструктаж",
];

export default function StroitelstvoPage() {
  return (
    <>
      {/* ===== HEADER ===== */}
            <SiteHeader />

      {/* ===== HERO ===== */}
      <main className="service-hero">
        <div className="service-hero-inner">
          <span className="section-label">Услуга</span>
          <h1 className="service-hero-title">{serviceName}</h1>
          <p className="service-hero-subtitle">{serviceDescription}</p>
          <div className="service-hero-buttons">
            <Link href="/#contacts" className="btn-primary">Получить расчёт</Link>
            <a href="#stages" className="btn-secondary">Этапы работ</a>
          </div>
        </div>
        <CookieNotice />
      </main>

      {/* ===== STAGES ===== */}
      <section className="service-section" id="stages">
        <div className="service-section-inner">
          <span className="section-label">Процесс</span>
          <h2 className="section-title">7 этапов — от участка до воды</h2>
          <p className="section-subtitle">
            Каждый этап фиксируем в договоре с сроками и стоимостью. Вы видите прогресс и контролируете бюджет.
          </p>
          <div className="stages-grid">
            {stages.map((stage) => (
              <div key={stage.num} className="stage-card">
                <div className="stage-num">{stage.num}</div>
                <h3 className="stage-title">{stage.title}</h3>
                <p className="stage-desc">{stage.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== INCLUDES ===== */}
      <section className="service-section service-section-alt">
        <div className="service-section-inner">
          <span className="section-label">Состав работ</span>
          <h2 className="section-title">Что входит в «под ключ»</h2>
          <p className="section-subtitle">
            Базовый состав работ. Конкретный список фиксируем в договоре после выезда на участок.
          </p>
          <div className="includes-grid">
            {includes.map((item) => (
              <div key={item} className="include-item">
                <svg className="include-icon" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== PRICE ===== */}
      <section className="service-section">
        <div className="service-section-inner">
          <span className="section-label">Стоимость</span>
          <h2 className="section-title">Из чего складывается цена</h2>
          <p className="section-subtitle">
            Стоимость зависит от размера чаши, типа оборудования, отделки, геодезии участка и логистики. При размере 4×2,5 м и стартовом наборе оборудования цена может начинаться от 800 000 ₽.
          </p>
          <div className="price-factors">
            <div className="price-factor">
              <h3>Размер и форма чаши</h3>
              <p>Размер чаши, площадь отделки, сложность геометрии.</p>
            </div>
            <div className="price-factor">
              <h3>Тип оборудования</h3>
              <p>Насос, фильтр, подогрев, система обеззараживания — подбираем под бюджет.</p>
            </div>
            <div className="price-factor">
              <h3>Отделка</h3>
              <p>Мозаика, плёнка ПВХ, натуральный камень — разный уровень и цена.</p>
            </div>
            <div className="price-factor">
              <h3>Участок и логистика</h3>
              <p>Геодезия, подъезд техники, вывоз грунта, расстояния.</p>
            </div>
          </div>
          <div className="price-cta">
            <p>Точный расчёт — после выезда на участок. Смета по пунктам, без скрытых статей.</p>
            <Link href="/#contacts" className="btn-primary">Получить расчёт</Link>
            <Link href="/calculator/" className="btn-secondary">Прикинуть бюджет онлайн</Link>
          </div>
        </div>
      </section>

      {/* ===== CTA ===== */}
      <section className="service-cta">
        <div className="service-cta-inner">
          <h2>Готовы обсудить проект?</h2>
          <p>
            Оставьте заявку — ответим в течение рабочего дня. Выезд инженера для оценки по Краснодару — бесплатно, за пределами города — по согласованию.
          </p>
          <p>{serviceAreaText}.</p>
          <div className="service-cta-buttons">
            <Link href="/#contacts" className="btn-primary">Оставить заявку</Link>
            <a href="tel:+79189332053" className="btn-secondary">+7 (918) 933-20-53</a>
          </div>
        </div>
      </section>

      {/* ===== FOOTER ===== */}
      <ServiceStructuredData name={serviceName} description={serviceDescription} url={url} />
      <SiteFooter />
    </>
  );
}