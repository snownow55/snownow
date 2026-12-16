"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useLanguage } from "@/components/language-provider";
import { MyFollowOverview } from "@/components/snow-follows";
import { MemberInvitation } from "@/components/member-invitation";
import { MyProfile, readProfile, type Profile } from "@/components/my-profile";
import { MySnowCalendar } from "@/components/my-snow-calendar";
import { OwnerPostActions } from "@/components/owner-post-actions";
import { PageShell } from "@/components/ui";
import { formatPostDate } from "@/lib/post-date";
import { resortDetailUrl } from "@/lib/home-return";
import { resortLabel } from "@/lib/i18n/place-names";
import type { PostEdit } from "@/lib/post-edit";
import { supabase } from "@/lib/supabase";
import { useResortMaster } from "@/lib/use-resort-master";

type Season = { start: string; today: string; post_count: number; day_count: number; like_count: number; days: string[];
  visits: { resort: string; post_count: number; day_count: number }[] };
type HistoryPost = PostEdit & { id: number; resort: string; created_at: string; updated_at: string | null; like_count: number };
const pageSize = 20;

function AccountPage({ userId }: { userId: string }) {
  useEffect(() => {
    if (window.location.hash === "#favorites") {
      document.getElementById("favorites")?.scrollIntoView();
    }
  }, []);
  const { locale, t, resortName } = useLanguage();
  const master = useResortMaster();
  const [revision, setRevision] = useState(0);
  const [seasonResult, setSeasonResult] = useState<{ revision: number; data?: Season }>();
  const [profile, setProfile] = useState<Profile>();
  const [favoriteIds, setFavoriteIds] = useState<number[]>();
  const [profileLoadFailed, setProfileLoadFailed] = useState(false);
  const [favoriteLoadFailed, setFavoriteLoadFailed] = useState(false);
  const [favoriteNotice, setFavoriteNotice] = useState("");
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [favorite, setFavorite] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [history, setHistory] = useState<{ key: string; rows?: HistoryPost[] }>();
  const historyKey = JSON.stringify([revision, day, offset]);
  const season = seasonResult?.revision === revision ? seasonResult.data : undefined;
  const currentHistory = history?.key === historyKey ? history : undefined;
  const resorts = master.data?.resorts ?? [];
  const name = (canonical: string) => {
    const resort = resorts.find((entry) => entry.name === canonical);
    return resort ? resortName(resort) : resortLabel(locale, { name: canonical, display_name: canonical });
  };

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const controller = new AbortController();
    void client.from("user_profiles").select("*").eq("user_id", userId).abortSignal(controller.signal).maybeSingle()
      .then(async ({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setProfileLoadFailed(true);
        else if (data) {
          setProfile(readProfile(data));
        } else {
          const details = await client.from("user_profiles").select("bio,is_public").limit(0).abortSignal(controller.signal);
          if (controller.signal.aborted) return;
          if (!details.error) setProfile({ nickname: "", avatar_jpeg: null, is_public: false, bio: "" });
          else {
            const { error: visibilityError } = await client.from("user_profiles").select("is_public").limit(0).abortSignal(controller.signal);
            if (!controller.signal.aborted) setProfile({ nickname: "", avatar_jpeg: null, is_public: visibilityError ? undefined : false });
          }
        }
      });
    void client.from("user_favorite_resorts").select("resort_id").eq("user_id", userId)
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setFavoriteLoadFailed(true);
        else setFavoriteIds(data.map((item) => item.resort_id));
      });
    return () => controller.abort();
  }, [userId]);

  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    void supabase.rpc("my_snow_season").abortSignal(controller.signal).then(({ data, error }) => {
      if (!controller.signal.aborted) setSeasonResult({ revision, data: error || !data ? undefined : data });
    });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    void supabase.rpc("my_snow_posts", { p_day: day, p_offset: offset }).abortSignal(controller.signal).then(({ data, error }) => {
      if (!controller.signal.aborted) setHistory({ key: historyKey, rows: error ? undefined : data ?? [] });
    });
    return () => controller.abort();
  }, [day, offset, historyKey]);

  async function changeFavorite(id: number, add: boolean) {
    if (!supabase || favoriteBusy || !favoriteIds || !Number.isInteger(id) || id <= 0) return;
    setFavoriteBusy(true);
    setFavoriteNotice("");
    try {
      const response = add
        ? await supabase.from("user_favorite_resorts").upsert({ user_id: userId, resort_id: id }, { onConflict: "user_id,resort_id", ignoreDuplicates: true })
        : await supabase.from("user_favorite_resorts").delete().eq("user_id", userId).eq("resort_id", id);
      if (response.error) throw new Error();
      setFavoriteIds(add ? [...new Set([...favoriteIds, id])] : favoriteIds.filter((item) => item !== id));
      setFavorite("");
    } catch {
      setFavoriteNotice("お気に入りを更新できませんでした。");
    } finally {
      setFavoriteBusy(false);
    }
  }

  function refresh() {
    setOffset(0);
    setRevision((value) => value + 1);
  }

  const number = new Intl.NumberFormat(locale);
  return <div className="mx-auto max-w-3xl space-y-4 p-4">
    <MyProfile userId={userId} profile={profile} loadFailed={profileLoadFailed} onSaved={setProfile} />
    <MyFollowOverview />
    <section className="ui-card p-4">
      <h2 className="mb-2 font-bold">{t("今シーズン")}</h2>
      {season ? <>
        <p className="mb-3 text-xs">{season.start} – {Number(season.start.slice(0, 4)) + 1}-10-31 (JST)</p>
        <dl className="grid grid-cols-3 gap-2 text-center">
          {([["滑走日数", season.day_count], ["投稿数", season.post_count], ["獲得いいね数", season.like_count]] as const).map(([label, count]) =>
            <div key={label} className="rounded-lg bg-brand-soft px-1 py-3"><dt className="text-xs">{t(label)}</dt>
              <dd className="mt-1 text-2xl font-bold">{number.format(count)}</dd></div>)}
        </dl>
        <p className="mt-2 text-xs">{t("滑走日と訪問先は投稿から集計します。")}</p>
      </> : seasonResult?.revision === revision
        ? <p role="alert">{t("集計を読み込めませんでした。")} <button className="underline" onClick={refresh}>{t("再読み込み")}</button></p>
        : <p role="status">{t("読み込み中…")}</p>}
    </section>

    {season && <MySnowCalendar today={season.today} start={season.start} days={season.days} selectedDay={day}
      onSelect={(selection) => {
        setDay(selection);
        setOffset(0);
        if (selection) document.getElementById("my-post-history")?.focus();
      }} />}

    <section className="ui-card space-y-3 p-4">
      <h2 id="favorites" tabIndex={-1} className="font-bold">{t("お気に入りスキー場")}</h2>
      {favoriteIds ? <>
        <ul className="divide-y">
          {favoriteIds.map((id) => {
            const resort = resorts.find((item) => item.id === id);
            return <li key={id} className="flex items-center justify-between gap-3 py-2">
              {resort ? <Link href={resortDetailUrl(resort.name)} className="text-brand underline">{resortName(resort)}</Link> : <span>{t("スキー場")} #{id}</span>}
              <button type="button" className="ui-secondary shrink-0" disabled={favoriteBusy} onClick={() => void changeFavorite(id, false)}>{t(locale === "zh-Hans" || locale === "zh-Hant" ? "お気に入り解除" : "解除")}</button>
            </li>;
          })}
        </ul>
        {!favoriteIds.length && <p className="text-sm">{t("お気に入りはまだありません。")}</p>}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void changeFavorite(Number(favorite), true); }}>
          <label className="min-w-0 flex-1 text-sm">{t("スキー場")}
            <select className="ui-input" value={favorite} onChange={(event) => setFavorite(event.target.value)} disabled={favoriteBusy || !resorts.length}>
              <option value="">{t("スキー場を選択してください")}</option>
              {resorts.filter((item) => item.is_active && !favoriteIds.includes(item.id)).map((item) =>
                <option key={item.id} value={item.id}>{resortName(item)}</option>)}
            </select></label>
          <button className="ui-primary" disabled={!favorite || favoriteBusy}>{t("お気に入りに追加")}</button>
        </form>
      </> : <p role={favoriteLoadFailed ? "alert" : "status"}>{t(favoriteLoadFailed ? "お気に入りを読み込めませんでした。" : "読み込み中…")}</p>}
      {master.error && <p role="alert">{t(master.error)}</p>}
      {favoriteNotice && <p role="alert">{t(favoriteNotice)}</p>}
    </section>

    <section className="ui-card space-y-3 p-4">
      <h2 id="my-post-history" tabIndex={-1} className="font-bold">{t("自分の投稿履歴")}</h2>
      {day && <p>{day} (JST)</p>}
      {!currentHistory ? <p role="status">{t("読み込み中…")}</p> : !currentHistory.rows
        ? <p role="alert">{t("投稿情報を取得できませんでした。")} <button className="underline" onClick={refresh}>{t("再読み込み")}</button></p>
        : <>
          {!currentHistory.rows.length && <p>{t("まだ投稿がありません")}</p>}
          {currentHistory.rows.slice(0, pageSize).map(({ id, resort, created_at, updated_at, like_count, ...fields }) =>
            <article key={`${id}:${updated_at}`} className="border-t py-3 text-sm">
              <h3 className="font-bold">{name(resort)}</h3>
              <p>{formatPostDate(created_at, locale)} (JST) · {t("いいね {count}件", { count: number.format(like_count) })}</p>
              <p className="mt-1 break-words">{[fields.area, fields.snow_type, fields.snowfall, fields.roughness, fields.crowd].map((value) => t(value)).join(" · ")}</p>
              <p className="mt-1 whitespace-pre-wrap break-words">{fields.comment}</p>
              <OwnerPostActions id={id} initial={fields} onChanged={refresh} />
            </article>)}
          <div className="flex gap-2">
            {offset > 0 && <button className="ui-secondary" onClick={() => setOffset(Math.max(0, offset - pageSize))}>{t("前のページ")}</button>}
            {currentHistory.rows.length > pageSize && <button className="ui-secondary" onClick={() => setOffset(offset + pageSize)}>{t("次のページ")}</button>}
          </div>
        </>}
    </section>

    <section className="ui-card space-y-2 p-4">
      <h2 className="font-bold">{t("今シーズンの訪問スキー場")}</h2>
      {season && (season.visits.length ? <ul>{season.visits.map((visit) =>
        <li key={visit.resort} className="flex justify-between gap-3 py-1 text-sm">
          <Link href={resortDetailUrl(visit.resort)} className="text-brand underline">{name(visit.resort)}</Link>
          <span>{t("{days}日 · {posts}件", { days: number.format(visit.day_count), posts: number.format(visit.post_count) })}</span>
        </li>)}</ul> : <p>{t("まだ投稿がありません")}</p>)}
    </section>
    <Link href="/settings" className="ui-secondary">{t("アカウント設定")}</Link>
  </div>;
}

export default function MyPage() {
  const { user, loading, logout } = useAuth();
  const [logoutFailed, setLogoutFailed] = useState(false);
  const { t } = useLanguage();
  return <PageShell>{loading ? <p role="status" className="p-4">{t("読み込み中…")}</p>
    : user && !user.is_anonymous ? <><AccountPage key={user.id} userId={user.id} />
      <div className="p-4">
        <button type="button" className="ui-secondary" onClick={async () => setLogoutFailed(!(await logout()))}>{t("ログアウト")}</button>
        {logoutFailed && <p role="alert">{t("ログアウトに失敗しました。もう一度お試しください。")}</p>}
      </div></>
    : <MemberInvitation />}</PageShell>;
}
