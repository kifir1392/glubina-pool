import type { Metadata } from "next";
import HomePage from "./HomePage";

export const metadata: Metadata = {
  title: "Глубина. — Бассейны в Краснодаре и Краснодарском крае",
  description:
    "«Глубина.» — проектирование, строительство, инженерные системы и обслуживание бассейнов. Работаем в Краснодаре и по всему Краснодарскому краю.",
  alternates: {
    canonical: "https://glubina-pool.ru",
  },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    url: "https://glubina-pool.ru",
    siteName: "Глубина",
    title: "Глубина. — Бассейны в Краснодаре и Краснодарском крае",
    description:
      "От проекта до обслуживания бассейна. Работаем в Краснодаре и по всему Краснодарскому краю.",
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
    title: "Глубина. — Бассейны в Краснодарском крае",
    description: "Проектирование, строительство и обслуживание бассейнов в Краснодаре и крае.",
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
