"use client";

import Carousel from "./Carousel";
import type { ContentItem } from "../content.generated";

export default function ReviewsCarousel({ items }: { items: ContentItem[] }) {
  return (
    <Carousel label="Отзывы клиентов">
      {items.map((item) => (
        <figure className="review-slide" key={item.slug}>
          {item.photos[0] ? (
            <img
              className="review-avatar"
              src={item.photos[0]}
              alt={`Фото клиента — ${item.title}`}
              loading="lazy"
            />
          ) : (
            <div className="review-avatar review-avatar-letter" aria-hidden="true">
              {item.title.trim().charAt(0).toUpperCase()}
            </div>
          )}
          <blockquote className="review-text">
            {item.text.map((p, j) => (
              <p key={j}>{p}</p>
            ))}
          </blockquote>
          <figcaption className="review-author">
            {item.title}
            {item.location && <span className="review-location"> · {item.location}</span>}
          </figcaption>
        </figure>
      ))}
    </Carousel>
  );
}
