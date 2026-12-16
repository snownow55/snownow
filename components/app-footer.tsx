"use client";
import { useLanguage } from "@/components/language-provider";

import Link from "next/link";

export function AppFooter() {
  const { t } = useLanguage();
  return <footer className="mt-auto border-t border-brand/15 bg-white px-4 py-5 text-sm text-brand">
    <nav aria-label={t("サービスについて")} className="mx-auto flex max-w-6xl flex-wrap justify-center gap-x-6 gap-y-2">
      <Link className="inline-flex min-h-11 items-center underline" href="/terms">{t("利用規約")}</Link>
      <Link className="inline-flex min-h-11 items-center underline" href="/privacy">{t("プライバシーポリシー")}</Link>
      <Link className="inline-flex min-h-11 items-center underline" href="/contact">{t("お問い合わせ")}</Link>
      <Link className="inline-flex min-h-11 items-center underline" href="/account/delete">{t("アカウントの削除はこちら")}</Link>
    </nav>
    <details className="mx-auto max-w-xl text-xs leading-relaxed text-slate-600">
      <summary className="cursor-pointer py-3 text-center text-sm text-brand">{t("ホーム画面に追加して使う")}</summary>
      <p>{t("iPhoneではSafariの共有メニューから「ホーム画面に追加」を選びます。")}</p>
      <p className="mt-2">{t("AndroidではChromeのメニューから「ホーム画面に追加」または「アプリをインストール」を選びます。")}</p>
      <p className="mt-2">{t("アプリ内ブラウザでは外部ブラウザで開いてください。最新情報の表示には通信が必要です。")}</p>
    </details>
  </footer>;
}
