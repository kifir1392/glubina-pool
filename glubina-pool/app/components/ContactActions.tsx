import Link from "next/link";

export default function ContactActions({ form = "/#form" }: { form?: string }) {
  return (
    <>
      <Link href={form} className="btn-primary">Оставить заявку</Link>
      <Link href="/#messengers" className="btn-secondary">Написать в мессенджер</Link>
    </>
  );
}
