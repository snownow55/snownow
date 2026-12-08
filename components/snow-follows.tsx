"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { contentSafetyChanged, useContentSafetyRevision } from "@/lib/use-content-safety";
import { supabase } from "@/lib/supabase";
import { useLanguage } from "./language-provider";
import { PersonSilhouette } from "./post-author";

type FollowStatus = { following_count: number; follower_count: number; is_following: boolean; can_follow: boolean };
type Peer = { profile_id: string; nickname: string; avatar_jpeg: string | null };
type Direction = "following" | "followers";
const labels = { following: "フォロー数", followers: "フォロワー数" } as const;
const pageSize = 20;

function useFollowStatus(profileId?: string) {
  const revision = useContentSafetyRevision();
  const [result, setResult] = useState<{ status?: FollowStatus; failed: boolean }>();
  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    void supabase.rpc("snow_follow_status", { p_profile: profileId ?? null }).abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ status: data?.[0], failed: !!error && error.code !== "PGRST202" });
      });
    return () => controller.abort();
  }, [profileId, revision]);
  return { status: result?.status, failed: result?.failed, setResult };
}

function FollowCounts({ status, selected, onSelect }: {
  status: FollowStatus; selected?: Direction; onSelect?: (direction: Direction) => void;
}) {
  const { t, locale } = useLanguage();
  const number = new Intl.NumberFormat(locale);
  return <div className="flex flex-wrap gap-2">
    {([["following", status.following_count], ["followers", status.follower_count]] as const).map(([key, count]) => {
      const content = <>{t(labels[key])} <strong>{number.format(count)}</strong></>;
      return onSelect
        ? <button key={key} type="button" aria-expanded={selected === key} aria-controls="member-follow-list"
          className={`ui-secondary gap-1 text-sm ${selected === key ? "!bg-brand-soft ring-1 ring-brand" : ""}`}
          onClick={() => onSelect(key)}>{content}</button>
        : <span key={key} className="rounded-lg bg-brand-soft px-3 py-2 text-sm">{content}</span>;
    })}
  </div>;
}

export function FollowProfileControls({ profileId }: { profileId: string }) {
  const { t } = useLanguage();
  const { status, failed, setResult } = useFollowStatus(profileId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function change() {
    if (!supabase || !status?.can_follow || busy) return;
    setBusy(true);
    setError(false);
    try {
      const { data, error } = await supabase.rpc("set_snow_follow", { p_profile: profileId, p_follow: !status.is_following });
      if (error || !data?.[0]) throw new Error();
      setResult({ status: data[0], failed: false });
      contentSafetyChanged();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  if (failed) return <p role="alert" className="text-sm">{t("フォロー情報を読み込めませんでした。")}</p>;
  if (!status) return null;
  return <div className="space-y-2">
    <FollowCounts status={status} />
    {status.can_follow && <button type="button" className={status.is_following ? "ui-secondary" : "ui-primary"}
      disabled={busy} onClick={() => void change()}>{t(status.is_following ? "フォロー解除" : "フォローする")}</button>}
    {error && <p role="alert" className="text-sm">{t("フォロー設定を保存できませんでした。")}</p>}
  </div>;
}

function FollowList({ direction }: { direction: Direction }) {
  const { t } = useLanguage();
  const [offset, setOffset] = useState(0);
  const revision = useContentSafetyRevision();
  const [result, setResult] = useState<{ offset: number; rows?: Peer[] }>();
  const current = result?.offset === offset ? result : undefined;

  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    void supabase.rpc("my_snow_follows", { p_direction: direction, p_offset: offset }).abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ offset, rows: error ? undefined : data ?? [] });
      });
    return () => controller.abort();
  }, [direction, offset, revision]);

  return <div className="space-y-2 border-t border-brand/15 pt-3">
    <h3 className="font-semibold">{t(direction === "following" ? "フォロー中のユーザー" : "フォロワー")}</h3>
    <p className="text-xs text-slate-600">{t("一覧にはプロフィールを公開している会員だけが表示されます。")}</p>
    {!current ? <p role="status" className="text-sm">{t("読み込み中…")}</p>
      : !current.rows ? <p role="alert" className="text-sm">{t("フォロー情報を読み込めませんでした。")}</p>
      : <>
        {!current.rows.length && <p className="text-sm">{t("表示できるユーザーはいません。")}</p>}
        <ul className="divide-y divide-brand/10">
          {current.rows.slice(0, pageSize).map((peer) => <li key={peer.profile_id}>
            <Link className="flex min-h-11 items-center gap-2 py-1 text-brand underline" href={"/profile/" + peer.profile_id}>
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-soft">
                {peer.avatar_jpeg
                  ? <Image src={peer.avatar_jpeg} width={32} height={32} alt="" unoptimized className="size-8 rounded-full object-cover" />
                  : <PersonSilhouette size={18} />}
              </span>
              <span className="wrap-anywhere">{peer.nickname || t("SNOW VIKING会員")}</span>
            </Link>
          </li>)}
        </ul>
        <div className="flex flex-wrap gap-2">
          {offset > 0 && <button type="button" className="ui-secondary text-sm" onClick={() => setOffset(offset - pageSize)}>{t("前のページ")}</button>}
          {current.rows.length > pageSize && <button type="button" className="ui-secondary text-sm" onClick={() => setOffset(offset + pageSize)}>{t("次のページ")}</button>}
        </div>
      </>}
  </div>;
}

export function MyFollowOverview() {
  const { t } = useLanguage();
  const { status, failed } = useFollowStatus();
  const [selected, setSelected] = useState<Direction>();
  if (failed) return <p role="alert" className="text-sm">{t("フォロー情報を読み込めませんでした。")}</p>;
  if (!status) return null;
  return <section className="ui-card space-y-3 p-4">
    <FollowCounts status={status} selected={selected} onSelect={(next) => setSelected(next === selected ? undefined : next)} />
    <div id="member-follow-list">{selected && <FollowList key={selected} direction={selected} />}</div>
  </section>;
}
