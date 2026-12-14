import { installationOffer } from "../lib/promotion.mjs";
import type { Metadata } from "next";

const offer = installationOffer.label ? ` ${installationOffer.label}.` : "";

export const metadata: Metadata = {
  title: "Калькулятор стоимости бассейна под ключ — Глубина",
  description:
    `Рассчитайте примерную стоимость бассейна под ключ: размер, подогрев, автоматика. Цена с чашей, стройкой, оборудованием и монтажом.${offer} Краснодар и Краснодарский край.`,
  keywords: [
    "калькулятор стоимости бассейна",
    "сколько стоит бассейн под ключ",
    "цена бассейна с подогревом",
    "стоимость бассейна с оборудованием",
    "бассейн под ключ цена",
  ],
  alternates: {
    canonical: "https://glubina-pool.ru/calculator/",
  },
  openGraph: {
    title: "Калькулятор стоимости бассейна под ключ",
    description:
      `Укажите размер и опции — получите примерную стоимость бассейна под ключ за минуту.${offer}`,
    url: "https://glubina-pool.ru/calculator/",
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

export default function CalculatorLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return children;
}
