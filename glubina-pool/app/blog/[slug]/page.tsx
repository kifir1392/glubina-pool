import ContactActions from "../../components/ContactActions";
import CookieNotice from "../../components/CookieNotice";
import { serializeJsonLd } from "../../lib/json-ld";
import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import SiteHeader from "../../components/SiteHeader";
import SiteFooter from "../../components/SiteFooter";
import { ARTICLES } from "../articles";
import { businessId } from "../../lib/service-area";

const topics = {
  stroitelstvo: { question: "Какую чашу выбрать для участка?", label: "Строительство бассейна под ключ" },
  proektirovanie: { question: "Что учесть до начала стройки?", label: "Проектирование бассейна" },
  servis: { question: "Как организовать уход за бассейном?", label: "Сервис и обслуживание" },
  "inzhenernye-sistemy": { question: "Как настроить автоматику бассейна?", label: "Инженерные системы" },
};

const breadcrumbs = [
  { name: "Главная", href: "/" },
  { name: "Статьи", href: "/blog/" },
];

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return ARTICLES.map((a) => ({ slug: a.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const article = ARTICLES.find((a) => a.slug === slug);
  if (!article) return {};
  const url = `https://glubina-pool.ru/blog/${article.slug}/`;
  return {
    title: article.metaTitle,
    description: article.description,
    keywords: article.keywords,
    alternates: { canonical: url },
    openGraph: {
      title: article.metaTitle,
      description: article.description,
      url,
      type: "article",
      publishedTime: article.date,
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
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default async function ArticlePage({ params }: Props) {
  const { slug } = await params;
  const article = ARTICLES.find((a) => a.slug === slug);
  if (!article) notFound();

  const topic = topics[article.service];
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.description,
    datePublished: article.date,
    dateModified: article.date,
    inLanguage: "ru",
    image: "https://glubina-pool.ru/og-image.jpg",
    author: {
      "@type": "Organization",
      name: "Глубина",
      url: "https://glubina-pool.ru",
    },
    publisher: { "@id": businessId },
    mainEntityOfPage: `https://glubina-pool.ru/blog/${article.slug}/`,
  };

  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: breadcrumbs.map(({ name, href }, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name,
      item: `https://glubina-pool.ru${href}`,
    })),
  };

  return (
    <>
      <SiteHeader />

      <main className="service-hero article-hero">
        <div className="service-hero-inner">
          <nav className="article-breadcrumbs" aria-label="Хлебные крошки">
            {breadcrumbs.map(({ href, name }, i) => (
              <Fragment key={href}>
                {i > 0 && <span aria-hidden="true">/</span>}
                <Link href={href}>{name}</Link>
              </Fragment>
            ))}
          </nav>
          <h1 className="service-hero-title article-title">{article.title}</h1>
          <div className="article-meta">
            <time dateTime={article.date}>{formatDate(article.date)}</time>
            <span aria-hidden="true">·</span>
            <span>{article.readMinutes} мин чтения</span>
          </div>
        </div>
        <CookieNotice />
      </main>

      <section className="service-section">
        <div className="service-section-inner">
          <article className="article-body">
            <p className="article-intro">{article.intro}</p>
            {article.sections.map((section, i) => (
              <section key={i}>
                {section.heading && <h2>{section.heading}</h2>}
                {section.paragraphs?.map((p, j) => (
                  <p key={j}>{p}</p>
                ))}
                {section.list && (
                  <ul>
                    {section.list.map((item, j) => (
                      <li key={j}>{item}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </article>
        </div>
      </section>

      <section className="service-cta">
        <div className="service-cta-inner">
          <h2>{topic.question}</h2>
          <p>Расскажите о своей задаче. На бесплатной консультации разберём варианты и подберём решение под ваш бюджет.</p>
          <div className="service-cta-buttons">
            <ContactActions />
          </div>
          <div className="service-links related-links">
            <Link className="service-link" href={`/services/${article.service}/`}>{topic.label}</Link>
            {(article.service === "stroitelstvo" || article.service === "proektirovanie") && (
              <Link className="service-link" href="/calculator/">Рассчитать стоимость</Link>
            )}
          </div>
        </div>
      </section>

      <SiteFooter />

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd) }}
      />
    </>
  );
}
