import type { MetadataRoute } from "next";
import { ARTICLES } from "./blog/articles";

const BASE = "https://glubina-pool.ru";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return [
    { url: `${BASE}/`, lastModified, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/services/stroitelstvo/`, lastModified, changeFrequency: "monthly", priority: 0.9 },
    { url: `${BASE}/services/proektirovanie/`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/services/inzhenernye-sistemy/`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/services/servis/`, lastModified, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE}/calculator/`, lastModified, changeFrequency: "monthly", priority: 0.9 },
    { url: `${BASE}/blog/`, lastModified, changeFrequency: "weekly", priority: 0.7 },
    ...ARTICLES.map((a) => ({
      url: `${BASE}/blog/${a.slug}/`,
      lastModified: new Date(a.date),
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
    { url: `${BASE}/privacy/`, lastModified, changeFrequency: "yearly", priority: 0.3 },
  ];
}
