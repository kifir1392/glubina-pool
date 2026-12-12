import type { Metadata } from "next";
import HomePage from "./HomePage";

export const metadata: Metadata = {
  title: "Глубина — Строительство бассейнов под ключ в Краснодаре",
  description:
    "Проектирование и строительство бассейнов в Краснодаре и на юге России. Инженерный подход, точные расчёты, гарантия до 5 лет. 12 лет опыта, 150+ реализованных объектов.",
  alternates: {
    canonical: "https://glubina-pool.ru",
  },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    url: "https://glubina-pool.ru",
    siteName: "Глубина",
    title: "Глубина — Строительство бассейнов под ключ в Краснодаре",
    description:
      "Инженерный подход к каждому проекту. Точные расчёты, проверенное оборудование, гарантия до 5 лет.",
    images: [
      {
        url: "/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "Глубина — строительство бассейнов под ключ в Краснодаре",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Глубина — Строительство бассейнов под ключ",
    description: "Инженерный подход, гарантия до 5 лет. Краснодар и юг России.",
    images: ["/og-image.jpg"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

export default HomePage;
