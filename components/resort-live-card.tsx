"use client";
import { useLanguage } from "@/components/language-provider";

import Link from "next/link";
import { resortDetailUrl } from "../lib/home-return";
import { PostLike, type PostReaction } from "./post-like";
import { PostAuthorLabel, type PostAuthor } from "./post-author";
import { ResortMemo } from "./resort-memo";
import { formatPostAge, formatPostDate } from "../lib/post-date";
import { postUrl, type Resort } from "../lib/resort-master";
import type { ResortPostSummary } from "../lib/resort-post-summary";

// Public posts are freely readable during the early release.
// Future paid access must add server authorization before passing data here.
export function ResortLiveCard({ resort, summary, postsLoading = false, postsError = "", returnTo, authors, reactions, onReaction }: {
  resort: Resort; summary?: ResortPostSummary; postsLoading?: boolean; postsError?: string; returnTo?: string;
  authors?: ReadonlyMap<number, PostAuthor>;
  reactions?: ReadonlyMap<number, PostReaction>; onReaction?: (row: PostReaction) => void;
}) {
  const { t, locale, resortName } = useLanguage();
  const latestPost = summary?.latest;
  const author = latestPost && authors?.get(latestPost.id);
  const reaction = latestPost && reactions?.get(latestPost.id);
  return (
    <article aria-labelledby={`resort-${resort.id}`}
      className="ui-card min-w-0 p-4 transition hover:border-brand/40">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`resort-${resort.id}`} className="text-base font-bold leading-snug break-words">{resortName(resort)}</h3>
          {latestPost && <p className="mt-1 text-[11px] text-slate-500">{t("最新投稿")} {summary?.count}{t("件")}</p>}
          {author && <PostAuthorLabel author={author} />}
        </div>
        {latestPost && <div className="shrink-0 text-right">
          <span aria-label={t("投稿からの経過時間")} className="inline-block rounded-full bg-accent-soft px-2 py-1 text-[11px] font-medium text-brand">{formatPostAge(latestPost.created_at, undefined, locale)}</span>
          <time dateTime={latestPost.created_at} aria-label={t("投稿日時（日本時間）")} className="mt-1 block text-[11px] text-slate-600">{formatPostDate(latestPost.created_at, locale)}</time>
        </div>}
      </div>
      {!latestPost && <p className="mb-3 text-xs text-slate-500">{postsLoading ? t("投稿情報を読み込んでいます…") : postsError ? t("投稿情報を表示できません") : t("現地投稿なし")}</p>}
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-brand/10">
        {([[t("雪質"), latestPost?.snow_type], [t("荒れ具合"), latestPost?.roughness], [t("営業開始後の降雪"), latestPost?.snowfall], [t("混雑"), latestPost?.crowd]] as const).map(([label, value]) => (
          <div key={label} className="min-w-0 bg-brand-soft px-3 py-2">
            <dt className="mb-0.5 text-[10px] font-medium text-slate-600">{t(label)}</dt>
            <dd className="text-xs font-semibold leading-relaxed break-words">{t(value?.trim() || "―")}</dd>
          </div>
        ))}
      </dl>
      {latestPost?.updated_at && <p className="mt-2 text-xs text-slate-500">{t("編集済み")}</p>}
      {latestPost && <ResortMemo key={`memo-${latestPost.id}`} area={latestPost.area} comment={latestPost.comment} />}
      {reaction && onReaction && <PostLike key={`reaction-${reaction.post_id}`} reaction={reaction} onSaved={onReaction} />}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Link href={resortDetailUrl(resort.name, returnTo)}
          className="ui-secondary gap-1 text-xs">
          {t("詳細を見る")} <span aria-hidden="true">↗</span>
        </Link>
        <Link href={postUrl(resort.name, resort.region_code, "detail")}
          className="ui-primary gap-1 text-xs">
          <span aria-hidden="true">＋</span>{t("投稿する")}
        </Link>
      </div>
    </article>
  );
}
