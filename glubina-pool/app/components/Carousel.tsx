"use client";

import { useRef, useState, type ReactNode } from "react";

export default function Carousel({
  label,
  children,
}: {
  label: string;
  children: ReactNode[];
}) {
  const [index, setIndex] = useState(0);
  const touchX = useRef<number | null>(null);
  const n = children.length;
  if (n === 0) return null;

  const go = (i: number) => setIndex(((i % n) + n) % n);

  return (
    <div
      className="carousel"
      role="group"
      aria-roledescription="карусель"
      aria-label={label}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          go(index - 1);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          go(index + 1);
        }
      }}
      onTouchStart={(e) => {
        touchX.current = e.touches[0].clientX;
      }}
      onTouchEnd={(e) => {
        if (touchX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (Math.abs(dx) > 48) go(index + (dx < 0 ? 1 : -1));
      }}
    >
      <div className="carousel-viewport">
        <div
          className="carousel-track"
          style={{ transform: `translateX(-${index * 100}%)` }}
        >
          {children.map((child, i) => (
            <div
              className="carousel-slide"
              key={i}
              aria-hidden={i !== index}
              inert={i !== index}
            >
              {child}
            </div>
          ))}
        </div>
      </div>
      {n > 1 && (
        <div className="carousel-controls">
          <button
            type="button"
            className="carousel-btn"
            onClick={() => go(index - 1)}
            aria-label="Предыдущий слайд"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <div className="carousel-dots">
            {children.map((_, i) => (
              <button
                key={i}
                type="button"
                className={`carousel-dot${i === index ? " active" : ""}`}
                onClick={() => go(i)}
                aria-label={`Слайд ${i + 1} из ${n}`}
                aria-current={i === index}
              />
            ))}
          </div>
          <button
            type="button"
            className="carousel-btn"
            onClick={() => go(index + 1)}
            aria-label="Следующий слайд"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
