import ContactActions from "../components/ContactActions";
import CookieNotice from "../components/CookieNotice";
import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "../components/SiteHeader";
import SiteFooter from "../components/SiteFooter";
import { ARTICLES } from "./articles";

export const metadata: Metadata = {
  title: "Статьи о бассейнах — выбор, строительство, обслуживание | Глубина",
  description:
    "Экспертные статьи о бассейнах: выбор чаши, уход и химия, стоимость обслуживания, ошибки при заказе. Опыт работы с бассейнами в Краснодарском крае.",
  keywords: [
    "статьи о бассейнах",
    "как выбрать бассейн",
    "строительство бассейна советы",
    "обслуживание бассейна",
    "уход за бассейном",
    "химия для бассейна",
  ],
  alternates: {
    canonical: "https://glubina-pool.ru/blog/",
  },
  openGraph: {
    title: "Статьи о бассейнах — выбор, строительство, обслуживание",
    description:
      "Экспертные материалы от инженеров «Глубины»: выбор чаши, уход и химия, расходы на содержание, ошибки при заказе.",
    url: "https://glubina-pool.ru/blog/",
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

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default function BlogPage() {
  return (
    <>
      <SiteHeader />

      <main className="service-hero">
        <div className="service-hero-inner">
          <span className="section-label">Блог</span>
          <h1 className="service-hero-title">Статьи о бассейнах</h1>
          <p className="service-hero-subtitle">
            Разбираем на примерах, как выбрать чашу, ухаживать за водой и избежать ошибок при заказе.
          </p>
        </div>
        <CookieNotice />
      </main>

      <section className="service-section">
        <div className="service-section-inner">
          <div className="blog-grid">
            {ARTICLES.map((a) => (
              <Link key={a.slug} href={`/blog/${a.slug}/`} className="blog-card">
                <div className="blog-card-meta">
                  <time dateTime={a.date}>{formatDate(a.date)}</time>
                  <span aria-hidden="true">·</span>
                  <span>{a.readMinutes} мин чтения</span>
                </div>
                <h2 className="blog-card-title">{a.title}</h2>
                <p className="blog-card-desc">{a.description}</p>
                <span className="blog-card-link">
                  Читать статью <span aria-hidden="true">→</span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="service-cta">
        <div className="service-cta-inner">
          <h2>Остались вопросы о бассейне?</h2>
          <p>Расскажите о своей задаче. На бесплатной консультации разберём варианты и подберём решение под ваш бюджет.</p>
          <div className="service-cta-buttons">
            <ContactActions />
          </div>
          <div className="service-links related-links">
            <Link className="service-link" href="/#services">Услуги</Link>
            <Link className="service-link" href="/calculator/">Рассчитать стоимость</Link>
          </div>
        </div>
      </section>

      <SiteFooter />
    </>
  );
}
