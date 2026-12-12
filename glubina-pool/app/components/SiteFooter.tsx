import { CookieSettings } from "./CookieNotice";
import Link from "next/link";

const SERVICE_LINKS = [
  { href: "/services/proektirovanie/", label: "Проектирование и дизайн" },
  { href: "/services/inzhenernye-sistemy/", label: "Инженерные системы" },
  { href: "/services/stroitelstvo/", label: "Строительство" },
  { href: "/services/servis/", label: "Сервис и обслуживание" },
];

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-grid">
          <div>
            <Link href="/" className="footer-logo">
              Глубина<span className="logo-accent">.</span>
            </Link>
            <p className="footer-desc">
              Инжиниринг и строительство бассейнов в Краснодарском крае.
              Проектирование, гидравлические расчеты, монтаж оборудования.
            </p>
          </div>
          <div>
            <h4 className="footer-title">Навигация</h4>
            <ul className="footer-list">
              <li><Link href="/">Главная</Link></li>
              <li><Link href="/#services">Услуги</Link></li>
              <li><Link href="/#portfolio">Портфолио</Link></li>
              <li><Link href="/#contacts">Контакты</Link></li>
            </ul>
          </div>
          <div>
            <h4 className="footer-title">Услуги и инструменты</h4>
            <ul className="footer-list">
              {SERVICE_LINKS.map((s) => (
                <li key={s.href}><Link href={s.href}>{s.label}</Link></li>
              ))}
              <li><Link href="/calculator/">Калькулятор стоимости</Link></li>
              <li><Link href="/blog/">Статьи о бассейнах</Link></li>
            </ul>
          </div>
          <div>
            <h4 className="footer-title">Контакты</h4>
            <ul className="footer-list">
              <li><span>Краснодар, Россия</span></li>
              <li><a href="tel:+79189332053">+7 (918) 933-20-53</a></li>
              <li><span>info@glubina-pool.ru</span></li>
            </ul>
          </div>
        </div>
        <div className="footer-bottom">
          © 2026 Глубина · ИП Никифоров Д.В. · ИНН 910514818620 · ОГРНИП 325911200032287 · <Link href="/privacy/">Политика конфиденциальности</Link> · <CookieSettings />
        </div>
      </div>
    </footer>
  );
}
