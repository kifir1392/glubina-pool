"use client";

import { useState } from "react";
import Carousel from "./Carousel";
import type { ContentItem } from "../content.generated";

function WorkPhotos({ item }: { item: ContentItem }) {
  const [i, setI] = useState(0);
  const n = item.photos.length;

  if (n === 0) {
    return (
      <div className="work-photo work-photo-empty">
        <span>Фото проекта</span>
      </div>
    );
  }

  return (
    <div className="work-photo">
      <img
        src={item.photos[i]}
        alt={`${item.title} — фото ${i + 1}`}
        loading="lazy"
      />
      {n > 1 && (
        <>
          <button
            type="button"
            className="work-photo-btn prev"
            onClick={() => setI((i - 1 + n) % n)}
            aria-label="Предыдущее фото"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <button
            type="button"
            className="work-photo-btn next"
            onClick={() => setI((i + 1) % n)}
            aria-label="Следующее фото"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </button>
          <span className="work-photo-count">
            {i + 1} / {n}
          </span>
        </>
      )}
    </div>
  );
}

export default function PortfolioCarousel({
  items,
  onWantSimilar,
}: {
  items: ContentItem[];
  onWantSimilar: (text: string) => void;
}) {
  return (
    <Carousel label="Портфолио — наши работы">
      {items.map((item) => (
        <article className="work-slide" key={item.slug}>
          <WorkPhotos item={item} />
          <div className="work-info">
            {item.location && <div className="portfolio-location">{item.location}</div>}
            <h3 className="portfolio-title">{item.title}</h3>
            {item.text.map((p, j) => (
              <p className="portfolio-specs" key={j}>{p}</p>
            ))}
            <button
              type="button"
              className="btn-secondary work-cta"
              onClick={() =>
                onWantSimilar(
                  `Здравствуйте! Понравился проект «${item.title}»${item.location ? ` (${item.location})` : ""}. Хочу похожий — обсудим?`
                )
              }
            >
              Хочу похожий
            </button>
          </div>
        </article>
      ))}
    </Carousel>
  );
}
