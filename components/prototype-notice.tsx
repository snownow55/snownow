"use client";

import { useLanguage } from "@/components/language-provider";

export function PrototypeNotice() {
  const { t } = useLanguage();
  return <aside aria-label={t("開発版について")} className="mb-3 rounded-xl border border-orange-200 bg-accent-soft px-3 py-2 text-xs leading-relaxed text-slate-700">
    <p className="font-semibold text-accent">{t("先行無料公開")}</p>
    <p>{t("現地の投稿情報はログインなしで無料閲覧できます。投稿にはメール確認済みアカウントでのログインが必要です。公式情報は掲載許可を確認した施設から順次表示します。")}</p>
  </aside>;
}
