import Link from "next/link";
import ContactActions from "../components/ContactActions";
import { REVIEW_ITEMS } from "../content.generated";
import { serviceAreaText } from "../lib/service-area";

export default function ServiceContact({ question }: { question: string }) {
  return (
    <section className="service-cta">
      <div className="service-cta-inner">
        <h2>{question}</h2>
        <p>Консультация и выезд по Краснодару бесплатны. Стоимость выезда по краю согласуем индивидуально.</p>
        <p>{serviceAreaText}.</p>
        <div className="service-cta-buttons">
          <ContactActions />
        </div>
        <nav className="service-links related-links" aria-label="Материалы по проекту">
          <Link className="service-link" href="/#portfolio">Наши работы</Link>
          {REVIEW_ITEMS.length > 0 && <Link className="service-link" href="/#reviews">Отзывы</Link>}
          <Link className="service-link" href="/calculator/">Стоимость бассейна под ключ</Link>
          <a className="service-link" href="tel:+79189332053">+7 (918) 933-20-53</a>
        </nav>
      </div>
    </section>
  );
}
