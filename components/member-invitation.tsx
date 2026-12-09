"use client";

import Link from "next/link";
import { useLanguage } from "./language-provider";

const benefits = [
  ["滑走日数を記録", "投稿した日を滑走カレンダーに記録できます。", "M5 5h14v15H5zM8 3v4m8-4v4M5 9h14m-10 5h2m3 0h2m-7 3h2"],
  ["訪問スキー場を振り返る", "投稿したスキー場をシーズンごとに振り返れます。", "M2 19l6-9 4 5 4-9 6 13zM14 11l2 1 2-1"],
  ["いいねとプロフィール", "投稿にいいねを送り、ニックネームや画像で自分を紹介できます。", "M12 20l-8-8a4.5 4.5 0 0 1 8-4 4.5 4.5 0 0 1 8 4z"],
  ["投稿者をフォロー", "参考になる投稿者のゲレンデ情報を絞り込めます。", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8v-2a5 5 0 0 1 5-5h3m6 0v8m-4-4h8"],
  ["お気に入りを登録", "よく行くスキー場や優先表示エリアを登録できます。", "M6 4h12v16l-6-4-6 4z"],
] as const;

export function MemberInvitation() {
  const { t } = useLanguage();
  return <section className="ui-card mx-auto my-4 max-w-2xl space-y-5 p-5 sm:p-8">
    <h1 className="text-2xl font-bold">{t("滑った思い出を、記録しよう。")}</h1>
    <ul className="grid gap-3 sm:grid-cols-2">
      {benefits.map(([title, description, path]) => <li key={title} className="flex gap-3 rounded-xl bg-brand-soft p-3">
        <svg aria-hidden="true" className="size-6 shrink-0 text-brand" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
        <div><p className="font-bold">{t(title)}</p><p className="mt-1 text-sm">{t(description)}</p></div>
      </li>)}
    </ul>
    <div className="flex flex-wrap gap-2">
      <Link href="/signup?next=%2Fme" className="ui-primary">{t("無料でアカウント登録")}</Link>
      <Link href="/login?next=%2Fme" className="ui-secondary">{t("ログイン")}</Link>
    </div>
  </section>;
}
