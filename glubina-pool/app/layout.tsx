import { key as consentKey } from "./lib/consent";
import Analytics from "./components/Analytics";
import sitemap from "./sitemap";
import { serializeJsonLd } from "./lib/json-ld";
import type { Metadata, Viewport } from "next";
import "./fonts.css";
import "./globals.css";
import { businessId, serviceArea, serviceAreaText } from "./lib/service-area";

export const metadata: Metadata = {
  // КРИТИЧНО: базовый URL для абсолютных ссылок в og:image
  metadataBase: new URL("https://glubina-pool.ru"),
  authors: [{ name: "Глубина", url: "https://glubina-pool.ru" }],
  creator: "Глубина",
  publisher: "Глубина",
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  verification: {
    yandex: "9e1ea5e5647779fc",
    google: "f0vbT6kolj9iH2HRG7Mwkkx-iSXbd8pzOyH985uZvPM",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#050914",
};

const jsonLd = {
  "@context": "https://schema.org",
  "@type": ["LocalBusiness", "HomeAndConstructionBusiness"],
  "@id": businessId,
  name: "Глубина",
  alternateName: "Glubina Pool",
  description: `Проектирование, строительство, инженерные системы и обслуживание бассейнов. ${serviceAreaText}.`,
  sameAs: [
    "https://wa.me/79189332053",
    "https://t.me/kifir1392",
    "https://max.ru/u/f9LHodD0cOK-dmsHmHp8b3svV1DuNjpMLo7knFS1OKLIqcj2i9jSPM63dJg",
  ],
  url: "https://glubina-pool.ru",
  telephone: "+7 (918) 933 20 53",
  email: "info@glubina-pool.ru",
  image: "https://glubina-pool.ru/og-image.jpg",
  logo: "https://glubina-pool.ru/favicon.ico",
  openingHoursSpecification: {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: [
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ],
    opens: "09:00",
    closes: "19:00",
  },
  priceRange: "₽₽₽",
  foundingDate: "2014",
  areaServed: serviceArea,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru">
      <head>
        {/* Hide the server-rendered prompt before first paint on return visits. */}
        <script dangerouslySetInnerHTML={{ __html: `
          (function(){try {
            var choice = localStorage.getItem("${consentKey}");
            if (choice === "accepted" || choice === "declined") {
              var rule = document.createElement("style");
              rule.id = "cookie-prepaint";
              rule.textContent = "main .cookie-notice{display:none}";
              document.head.append(rule);
            }
          } catch {}})()
        ` }} />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="preload" href="/fonts/golos-text/cyrillic.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/golos-text/latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />

        {/* JSON-LD разметка */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        />

      </head>
      <body>
        <Analytics paths={[...sitemap().map(({ url }) => new URL(url).pathname), "/privacy/"]} />
        {children}
      </body>
    </html>
  );
}
