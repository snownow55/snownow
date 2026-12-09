"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "./auth-provider";
import type { PostAuthor } from "./post-author";
import { useLanguage } from "./language-provider";
import { supabase } from "@/lib/supabase";

export type PostReaction = { post_id: number; like_count: number; liked: boolean; can_like: boolean };

export function usePostReactions(ids: number[], viewer: string, revision: string | number = 0) {
  const key = [...new Set(ids)].sort((a, b) => a - b).join(",");
  const scope = JSON.stringify([key, viewer, revision]);
  const [result, setResult] = useState<{ scope: string; rows: PostReaction[]; failed: boolean }>();
  const [authors, setAuthors] = useState<{ scope: string; rows: PostAuthor[] }>();
  useEffect(() => {
    const client = supabase;
    if (!key || !client) return;
    let active = true;
    const ids = key.split(",").map(Number);
    const batches = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, (i + 1) * 100));
    void Promise.all(batches.map((p_ids) => client.rpc("snow_post_reactions", { p_ids }))).then((responses) => {
      if (!active) return;
      const failed = responses.some((response) => response.error);
      setResult({ scope, failed, rows: failed ? [] : responses.flatMap((response) => response.data ?? []) });
    }).catch(() => { if (active) setResult({ scope, failed: true, rows: [] }); });
    void Promise.all(batches.map(async (p_ids) => {
      const followDetails = await client.rpc("snow_post_follow_details", { p_ids });
      const details = followDetails.error?.code === "PGRST202"
        ? await client.rpc("snow_post_author_details", { p_ids })
        : followDetails;
      return details.error?.code === "PGRST202"
        ? client.rpc("snow_post_authors", { p_ids })
        : details;
    })).then((responses) => {
      if (active) setAuthors({ scope, rows: responses.flatMap((response) => response.data ?? []) });
    }).catch(() => { if (active) setAuthors({ scope, rows: [] }); });
    return () => { active = false; };
  }, [key, scope]);

  const current = result?.scope === scope ? result : undefined;
  return {
    authors: new Map(authors?.scope === scope ? authors.rows.map((row) => [row.post_id, row]) : []),
    rows: new Map(current?.rows.map((row) => [row.post_id, row])),
    failed: current?.failed ?? false,
    update(row: PostReaction) {
      setResult((previous) => previous?.scope === scope
        ? { ...previous, rows: previous.rows.map((item) => item.post_id === row.post_id ? row : item) }
        : previous);
    },
  };
}

export function PostLike({ reaction, onSaved }: {
  reaction: PostReaction; onSaved: (row: PostReaction) => void;
}) {
  const { t, locale } = useLanguage();
  const { user, loading } = useAuth();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = reaction.liked ? t("いいねを取り消す") : t("いいね");
  const count = new Intl.NumberFormat(locale).format(reaction.like_count);
  const content = <><span aria-hidden="true">{reaction.liked ? "♥" : "♡"}</span> {count}</>;

  async function change() {
    if (!supabase || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const response = await supabase.rpc("set_snow_post_like", { p_post: reaction.post_id, p_liked: !reaction.liked });
      if (response.error || !response.data?.[0]) throw new Error();
      onSaved(response.data[0]);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <div className="mt-2 text-sm">
    {loading || (user && !user.is_anonymous && !reaction.can_like)
      ? <span aria-label={t("いいね {count}件", { count })}>{content}</span>
      : !user || user.is_anonymous
        ? <Link className="ui-secondary text-sm" href="/login" aria-label={t("ログインしていいね（{count}件）", { count })}>{content}</Link>
        : <button className="ui-secondary text-sm" type="button" aria-pressed={reaction.liked}
          aria-label={`${label} (${count})`} disabled={busy} onClick={() => void change()}>{content}</button>}
    {failed && <p className="text-xs text-red-700" role="alert">{t("いいねを更新できませんでした。")}</p>}
  </div>;
}
