"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { useLanguage } from "@/components/language-provider";

const tabs = [
  { href: "/", label: "ホーム", path: "M3 10l9-7 9 7v10h-6v-6H9v6H3z" },
  { href: "/me#favorites", label: "お気に入り", path: "M12 21 4 13a5 5 0 0 1 8-6 5 5 0 0 1 8 6z" },
  { href: "/post", label: "投稿", path: "M13 5H4v15h15v-9M9 15l1-4 9-9 3 3-9 9z" },
  { href: "/me", label: "マイページ", path: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM6 19a6 6 0 0 1 12 0" },
] as const;

function watchHash(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

export function MobileNav({ clientNavigation = false }: { clientNavigation?: boolean } = {}) {
  const { t } = useLanguage();
  const pathname = usePathname();
  const hash = useSyncExternalStore(watchHash, () => window.location.hash, () => "");
  const current = pathname === "/me" ? pathname + (hash === "#favorites" ? hash : "") : pathname;

  return <>
    <div aria-hidden="true" className="h-[calc(3.75rem+env(safe-area-inset-bottom))] shrink-0 sm:hidden" />
    <nav aria-label={t("メインナビゲーション")} className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-brand/15 bg-white pb-[env(safe-area-inset-bottom)] sm:hidden">
      {tabs.map(({ href, label, path }) => {
        const active = current === href;
        const attrs = {
          href,
          "aria-current": active ? "page" as const : undefined,
          className: `flex h-[3.75rem] flex-col items-center justify-center gap-1 text-xs ${active ? "font-bold text-brand" : "text-ink"}`,
          children: <><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>{t(label)}</>,
        };
        if (!clientNavigation && href.startsWith("/me")) return <a key={href} {...attrs} />;
        return <Link key={href} {...attrs} />;
      })}
    </nav>
  </>;
}
