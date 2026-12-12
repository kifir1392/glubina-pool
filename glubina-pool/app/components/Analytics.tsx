"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { subscribe } from "../lib/consent";
import { contactClick, pageView } from "../lib/analytics";

export default function Analytics({ paths }: { paths: string[] }) {
  const pathname = usePathname();
  useEffect(() => {
    const refresh = () => pageView(paths);
    refresh();
    const unsubscribe = subscribe(refresh);
    document.addEventListener("click", contactClick, true);
    return () => {
      unsubscribe();
      document.removeEventListener("click", contactClick, true);
    };
  }, [pathname, paths]);
  return null;
}
