"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { choose, readChoice, subscribe, type Choice } from "../lib/consent";

function Panel({ close }: { close?: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  const id = close ? "cookie-settings-title" : "cookie-notice-title";
  useEffect(() => {
    if (close) title.current?.focus();
  }, [close]);

  function select(choice: Choice) {
    choose(choice);
    close?.();
  }

  return (
    <aside className="cookie-notice" aria-labelledby={id}
      onKeyDown={event => { if (event.key === "Escape") close?.(); }}>
      <h2 id={id} ref={title} tabIndex={-1}>Использование cookie</h2>
      <p>Мы используем cookie и Яндекс Метрику для анализа посещаемости и улучшения работы сайта.{" "}
        Подробнее в <Link href="/privacy/" prefetch={false}>политике конфиденциальности</Link>
      </p>
      <div>
        <button type="button" onClick={() => select("accepted")}>Принять</button>
        <button type="button" onClick={() => select("declined")}>Отклонить</button>
      </div>
    </aside>
  );
}

export default function CookieNotice() {
  const choice = useSyncExternalStore(subscribe, readChoice, () => null);
  useEffect(() => {
    if (!readChoice()) document.getElementById("cookie-prepaint")?.remove();
  }, [choice]);
  return choice === null ? <Panel /> : null;
}

export function CookieSettings() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return (
    <>
      <button className="cookie-settings" type="button" ref={trigger}
        aria-expanded={open} onClick={() => setOpen(!open)}>Настройки cookie</button>
      {open && <Panel close={close} />}
    </>
  );
}
