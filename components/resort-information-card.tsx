"use client";
import { useLanguage } from "@/components/language-provider";

import Link from "next/link";
import type { OfficialCondition } from "@/lib/official-conditions";
import { OfficialConditions } from "./official-conditions";
import { resortDetailUrl } from "../lib/home-return";
import { postUrl, type Resort } from "../lib/resort-master";
import { formatPostAge, formatPostDate } from "../lib/post-date";

function ResortActions({ resort, returnTo }: { resort: Resort; returnTo?: string }) {
  const { t } = useLanguage();
  return <div className="mt-3 grid grid-cols-2 gap-2">
    <Link href={resortDetailUrl(resort.name, returnTo)} className="ui-secondary gap-1 text-xs">{t("詳細を見る")} <span aria-hidden="true">↗</span></Link>
    <Link href={postUrl(resort.name, resort.region_code, "detail")} className="ui-primary gap-1 text-xs"><span aria-hidden="true">＋</span>{t("投稿する")}</Link>
  </div>;
}

// Official data remains separate from user posts and their classifications.
export function MorningResortCard({ resort, returnTo, condition, now, loading }: { resort: Resort; returnTo?: string; condition?: OfficialCondition; now?: Date | null; loading?: boolean }) {
  const { t, resortName } = useLanguage();
  return <article aria-labelledby={`resort-${resort.id}`} className="ui-card min-w-0 p-4">
    <div className="mb-3">
      <p className="mb-1 text-[10px] font-semibold text-brand">{t("公式情報・無料")}</p>
      <h3 id={`resort-${resort.id}`} className="text-base font-bold leading-snug break-words">{resortName(resort)}</h3>
    </div>
    <OfficialConditions condition={condition} now={now} loading={loading} />
    <Link href={resortDetailUrl(resort.name, returnTo)}
      className="ui-primary mt-3 w-full min-w-0 px-2 text-xs leading-relaxed break-words sm:text-sm">
      {t("今のゲレンデコンディションを見る")}
    </Link>
  </article>;
}

export type LatestPostStatus = { state: "loading" | "error" } | { state: "ready"; createdAt: string | null };

// Receives only the master and public timestamp metadata, never post contents
// or an entitlement flag. Blurred shapes are fixed decoration.
export function LockedResortCard({ resort, latest, returnTo }: { resort: Resort; latest: LatestPostStatus; returnTo?: string }) {
  const { t, resortName, locale } = useLanguage();
  const createdAt = latest.state === "ready" ? latest.createdAt : null;
  return <article aria-labelledby={`resort-${resort.id}`} className="ui-card min-w-0 p-3 sm:p-4">
    <h3 id={`resort-${resort.id}`} className="text-base font-bold leading-snug break-words">{resortName(resort)}</h3>
    <div className="mt-1 min-h-10 text-[11px] leading-relaxed text-slate-600">
      <p aria-label={t("投稿状況")}>{latest.state === "loading" ? t("投稿日時を読み込み中…") : latest.state === "error" ? t("投稿日時を取得できません") : createdAt ? t("最新投稿あり") : t("投稿なし")}
        {createdAt && <span aria-label={t("投稿からの経過時間")} className="ml-2 font-semibold text-brand">{formatPostAge(createdAt, undefined, locale)}</span>}
      </p>
      {createdAt && <time dateTime={createdAt} aria-label={t("投稿日時（日本時間）")}>{formatPostDate(createdAt, locale)}</time>}
    </div>
    <div className="relative mt-2 flex min-h-8 items-center gap-2 overflow-hidden rounded-lg bg-brand-soft px-3 py-2">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-end gap-2 px-3 opacity-40 blur-sm select-none">
        {["w-12", "w-8", "w-10"].map((width) => <span key={width} className={`h-3 rounded bg-brand/30 ${width}`} />)}
      </div>
      <svg aria-hidden="true" className="relative size-3.5 shrink-0 text-brand" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="5" y="10" width="14" height="11" rx="3" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></svg>
      <p className="relative text-[11px] font-medium">{t("投稿内容はロック中")}</p>
    </div>
    <ResortActions resort={resort} returnTo={returnTo} />
  </article>;
}
