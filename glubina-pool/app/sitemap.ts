import type { MetadataRoute } from "next";
import { ARTICLES } from "./blog/articles";

const BASE = "https://glubina-pool.ru";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${BASE}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/services/stroitelstvo/`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${BASE}/services/proektirovanie/`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/services/inzhenernye-sistemy/`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/services/servis/`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE}/calculator/`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${BASE}/blog/`, changeFrequency: "weekly", priority: 0.7 },
    ...ARTICLES.map((a) => ({
      url: `${BASE}/blog/${a.slug}/`,
      lastModified: new Date(a.date),
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ];
}
