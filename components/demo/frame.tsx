"use client";
import { LanguageSelect, useLanguage } from "@/components/language-provider";
import Link from "next/link";
import { Brand } from "@/components/ui";
import { DEMO_DAY_LABEL } from "@/lib/demo/data";

export function DemoFrame({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage();
  return <div className="ui-page">
    <header className="border-b border-brand/15 bg-white px-4 py-3">
      <div className="mx-auto max-w-6xl">
        <Link href="/demo" aria-label={t("SNOW VIKING デモ一覧")}><Brand /></Link>
        <LanguageSelect />
        <p className="mt-2 text-sm font-bold text-brand">{t("スキー場関係者向けデモ")}</p>
        <p className="mt-1 text-xs text-slate-600">{t("ブラウザ内で投稿体験・ログイン／課金不要")}</p>
      </div>
    </header>
    <aside aria-label={t("デモの注意事項")} className="sticky top-0 z-20 border-b border-orange-200 bg-accent-soft px-4 py-3 text-xs leading-relaxed text-slate-800">
      <div className="mx-auto max-w-6xl">
        <p>{t("この画面はサービス紹介用のデモです。旭川・富良野エリアの投稿はすべて架空のサンプルであり、実際のスキー場のコンディションを示すものではありません。")}</p>
        <p>{t("施設名の掲載は、提携や公式情報の連携完了を意味しません。公式情報は未取得です。")}</p>
        <p>{t("体験投稿の内容は体験用であり、実際のゲレンデ状況として公開されません。このブラウザ内にのみ保存されます。")}</p>
        <p className="mt-1 font-semibold text-accent">{t("固定サンプルのデモ想定日：")}{t(DEMO_DAY_LABEL)} · {t("表示時刻はすべて日本時間")}</p>
      </div>
    </aside>
    {children}
  </div>;
}
