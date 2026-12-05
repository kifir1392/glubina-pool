import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Калькулятор стоимости бассейна под ключ — Глубина",
  description:
    "Рассчитайте ориентировочную стоимость бассейна: размер чаши, бетон или композит, отделка, подогрев и опции. Вилка цены и сроки за минуту. Краснодар и юг России.",
  keywords: [
    "калькулятор стоимости бассейна",
    "сколько стоит бассейн под ключ",
    "цена бассейна с подогревом",
    "стоимость композитного бассейна",
    "бетонный бассейн цена",
  ],
  alternates: {
    canonical: "https://glubina-pool.ru/calculator/",
  },
  openGraph: {
    title: "Калькулятор стоимости бассейна под ключ",
    description:
      "Соберите конфигурацию бассейна и получите ориентировочную вилку цены и сроки за минуту.",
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
