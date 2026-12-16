"use client";
import { usePostReactions } from "@/components/post-like";
import { useLanguage } from "@/components/language-provider";

import Link from "next/link";
import { PrototypeNotice } from "@/components/prototype-notice";
import { PageShell } from "@/components/ui";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useContentSafetyRevision } from "@/lib/use-content-safety";
import { usePostDay } from "@/lib/use-post-day";
import { useResortMaster } from "@/lib/use-resort-master";
import { useOfficialConditions } from "@/lib/use-official-conditions";
import { useRegionPreferences } from "@/lib/use-region-preferences";
import { prioritizeRegions } from "@/lib/region-preferences";
import { resortSearchNames } from "@/lib/i18n/place-names";
import { RESORT_READINGS, sortResorts, type ResortSort } from "@/lib/resort-sort";
import { loadFollowedResortPostSummaries, loadResortPostSummaries, POSTS_ERROR, type ResortPostSummary } from "@/lib/resort-post-summary";
import { ResortLiveCard } from "@/components/resort-live-card";
import { MorningResortCard } from "@/components/resort-information-card";

function searchText(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("ja").replace(/[\s’'・-]+/g, "").replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60));
}

function Home() {
  const { t, regionName } = useLanguage();
  const searchParams = useSearchParams();
  const postDay = usePostDay();
  const safetyRevision=useContentSafetyRevision();
  const master = useResortMaster();
  const preferences = useRegionPreferences();
  const orderedRegions = prioritizeRegions(master.data?.regions ?? [], preferences.codes);
  const regionCode = searchParams.get("region") ?? "all";
  const allRegions = regionCode === "all";
  const selectedRegion = master.data?.regions.find((region) => region.code === regionCode);
  const resortsInRegion = useMemo(() => master.data?.resorts.filter(
    (resort) => (allRegions || resort.region_code === selectedRegion?.code) && resort.is_active,
  ) ?? [], [master.data, selectedRegion?.code, allRegions]);
  const tab = searchParams.get("tab") === "live" ? "live" : "morning";
  const search = searchParams.get("search") ?? "";
  const followedOnly = tab === "live" && !!preferences.user && searchParams.get("follow") === "1";
  const searchInput = useRef<HTMLInputElement>(null);
  const composingSearch = useRef(false);

  useEffect(() => {
    // Keep URL-driven changes (such as clearing search) in sync outside composition.
    const input = searchInput.current;
    if (!composingSearch.current && input && input.value !== search) input.value = search;
  }, [search]);
  const sortOrder: ResortSort = searchParams.get("sort") === "latest" ? "latest" : "kana";
  function updateListState(changes: Record<string, string>) {
    // Read the current URL synchronously so rapid filter changes cannot overwrite each other.
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    window.history.replaceState(null, "", `/?${params.toString()}`);
  }
  function commitSearch(value: string) {
    const current = new URLSearchParams(window.location.search).get("search") ?? "";
    if (value !== current) updateListState({ search: value });
  }

  const returnTo = `/?${new URLSearchParams({
    region: regionCode,
    tab,
    sort: sortOrder,
    ...(followedOnly ? { follow: "1" } : {}),
    ...(search ? { search } : {}),
  }).toString()}`;
  const postKey = JSON.stringify([postDay, preferences.user?.id??"anonymous", safetyRevision, followedOnly, resortsInRegion.map((resort) => resort.name)]);
  const [postState, setPostState] = useState<{
    key: string;
    summaries: Map<string, ResortPostSummary>;
    error: string;
  } | null>(null);
  // A new region never uses the previous region's dates for sorting.
  const currentPosts = postState?.key === postKey ? postState : null;
  const postsLoading = resortsInRegion.length > 0 && !currentPosts;
  const postsError = currentPosts?.error ?? "";
  const summaries = currentPosts?.summaries ?? new Map<string, ResortPostSummary>();
  const latestDates = new Map([...summaries].flatMap(([name, summary]) => summary.latest ? [[name, summary.latest.created_at] as const] : []));
  const official = useOfficialConditions(tab === "morning");
  const resorts = tab === "morning" ? resortsInRegion.filter((resort) => resort.name !== "和寒東山スキー場") : resortsInRegion;
  const groups = orderedRegions.filter((region) => allRegions || region.code === regionCode).map((region) => ({
    region, resorts: sortResorts(resorts.filter((resort) => resort.region_code === region.code), tab === "morning" ? "kana" : sortOrder, latestDates),
  }));
  const query = searchText(search.trim());
  const matchingResorts = resorts.filter((resort) => [resort.name, resort.display_name, ...resortSearchNames(resort.name), Object.hasOwn(RESORT_READINGS, resort.name) ? RESORT_READINGS[resort.name] : ""].some((name) => searchText(name).includes(query)));
  const visibleResorts = followedOnly ? matchingResorts.filter((resort) => summaries.has(resort.name)) : matchingResorts;


  const reactions = usePostReactions(tab === "live" ? visibleResorts.flatMap((resort) => {
    const post = summaries.get(resort.name)?.latest;
    return post ? [post.id] : [];
  }) : [], preferences.user?.id ?? "", postKey);

  useEffect(() => {
    if (tab !== "live" || !postDay || !resortsInRegion.length) return;
    const controller = new AbortController();
    const load = followedOnly ? loadFollowedResortPostSummaries : loadResortPostSummaries;
    load(supabase, resortsInRegion, controller.signal, postDay).then(
      (summaries) => {
        if (!controller.signal.aborted) setPostState({ key: postKey, summaries, error: "" });
      },
      () => {
        if (!controller.signal.aborted) setPostState({ key: postKey, summaries: new Map(), error: POSTS_ERROR });
      },
    );
    return () => controller.abort();
  }, [resortsInRegion, postKey, tab, postDay, followedOnly]);


  return (
    <PageShell>
      <div className="mx-auto max-w-6xl px-4 py-4 sm:px-6 sm:py-6">
        <h1 className="sr-only">{t("スキー場のコンディション")}</h1>

        <div role="tablist" aria-label={t("情報の種類")} className="mb-4 grid grid-cols-2 gap-2 rounded-2xl border border-brand/15 bg-white p-2">
          {([["morning", t("朝のコンディション"), t("無料・公式情報")], ["live", t("ゲレンデの今"), t("ユーザー現地投稿")]] as const).map(([value, label, caption]) => (
            <button key={value} id={`tab-${value}`} role="tab" aria-selected={tab === value}
              aria-controls="information-panel" tabIndex={tab === value ? 0 : -1}
              onClick={() => updateListState({ tab: value })}
              onKeyDown={(event) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === "Home" ? "morning" : event.key === "End" ? "live" : tab === "morning" ? "live" : "morning";
                updateListState({ tab: next });
                document.getElementById(`tab-${next}`)?.focus();
              }}
              className={`min-h-14 rounded-xl px-2 py-2 text-xs font-bold sm:text-sm ${tab === value ? "bg-brand text-white shadow-sm" : "text-brand hover:bg-brand-soft"}`}>
              <span className="block">{label}</span><span className="mt-1 block text-[10px] font-normal">{caption}</span>
            </button>
          ))}
        </div>
        <PrototypeNotice />
        <div id="information-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0}>
          {tab === "live" && <aside aria-label={t("現地情報の閲覧案内")} className="mb-3 rounded-xl border border-orange-200 bg-accent-soft px-3 py-2">
            <p className="text-xs leading-relaxed">{t("先行無料公開中。現地の投稿情報はログインなしで閲覧できます。")}</p>
            <Link href="/access" className="inline-flex min-h-11 items-center text-xs font-bold text-brand underline underline-offset-4">{t("閲覧方法を見る")}</Link>
            <p className="text-[10px] leading-relaxed text-slate-600">{t("登録なしで匿名投稿できます。")}</p>
          </aside>}

          <Link href="/settings" className="mb-3 inline-flex min-h-11 items-center text-sm text-brand underline">{t("登録エリアを設定")}</Link>
          {preferences.error && <p role="alert" className="mb-3 text-sm text-amber-900">{t(preferences.error)} {t("通常のエリア順で表示しています。")}<button onClick={preferences.retry} className="ml-2 underline">{t("再読み込み")}</button></p>}
          {master.loading && <p role="status" className="mb-6 text-sm text-slate-600">{t("エリア・スキー場を読み込んでいます…")}</p>}
          {master.error && (
            <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm" role="alert">
              <p className="text-amber-900">{t(master.error)}</p>
              <button className="min-h-11 py-3 font-semibold text-brand" onClick={master.retry}>{t("再読み込み")}</button>
            </div>
          )}
          {master.data && (
            <section aria-label={t("エリア選択")} className="mb-3 rounded-2xl border border-brand/15 bg-white p-2 md:p-4">
              <div className="md:hidden">
                <label htmlFor="home-region" className="sr-only">{t("地域を選択")}</label>
                <select id="home-region" className="ui-input text-sm font-semibold text-brand" value={allRegions ? "all" : selectedRegion?.code ?? ""}
                  onChange={(event) => updateListState({ region: event.target.value })}>
                  <option value="all">{t("全エリア（登録エリア優先）")}</option>
                  {!allRegions && !selectedRegion && <option value="" disabled>{t("地域を選択してください")}</option>}
                  {orderedRegions.map((region) => <option key={region.code} value={region.code}>{regionName(region)}</option>)}
                </select>
              </div>
              <h2 className="mb-3 hidden text-xs font-semibold text-slate-600 md:block">{t("エリアを選ぶ")}</h2>
              <div className="hidden grid-cols-3 gap-2 md:grid lg:grid-cols-5">
                <button aria-pressed={allRegions} onClick={() => updateListState({ region: "all" })} className={`ui-tab ${allRegions ? "ui-tab-active" : "ui-tab-idle"}`}>{t("全エリア（登録エリア優先）")}</button>
                {orderedRegions.map((region) => (
                  <button key={region.code} aria-label={regionName(region)} aria-pressed={region.code === selectedRegion?.code}
                    onClick={() => updateListState({ region: region.code })}
                    className={`ui-tab break-words ${region.code === selectedRegion?.code ? "ui-tab-active" : "ui-tab-idle"}`}>
                    {regionName(region).split("・").map((part, index, parts) => <span key={index} className="inline-block">{part}{index < parts.length - 1 ? "・" : ""}</span>)}
                  </button>
                ))}
              </div>
              {!allRegions && !selectedRegion && <p role="alert" className="mt-3 text-sm text-amber-900">{t("指定されたエリアが見つかりません。エリアを選び直してください。")}</p>}
            </section>
          )}
          {master.data && (allRegions || selectedRegion) && <div className="mb-3">
            <label htmlFor="resort-search" className="mb-2 block text-xs font-semibold text-brand">{t("スキー場を検索")} <span className="font-normal text-slate-600">{t("（表示中のエリア内）")}</span></label>
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <svg aria-hidden="true" className="pointer-events-none absolute top-4 left-3 size-4 text-brand" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></svg>
                <input id="resort-search" type="search" ref={searchInput} defaultValue={search}
                  onCompositionStart={() => { composingSearch.current = true; }}
                  onCompositionEnd={(event) => {
                    composingSearch.current = false;
                    commitSearch(event.currentTarget.value);
                  }}
                  onChange={(event) => {
                    if (composingSearch.current || (event.nativeEvent as InputEvent).isComposing) return;
                    commitSearch(event.currentTarget.value);
                  }} className="ui-input pl-10" placeholder={t("スキー場名・読み仮名")} maxLength={200} />
              </div>
              {search && <button type="button" className="ui-secondary text-xs" onClick={() => updateListState({ search: "" })}>{t("検索をクリア")}</button>}
            </div>
          </div>}
          {tab === "live" && preferences.user && <fieldset className="mb-3 flex flex-wrap gap-2">
            <legend className="sr-only">{t("投稿者で絞り込む")}</legend>
            <button type="button" aria-pressed={!followedOnly} className={`ui-tab px-3 ${!followedOnly ? "ui-tab-active" : "ui-tab-idle"}`}
              onClick={() => updateListState({ follow: "" })}>{t("すべて")}</button>
            <button type="button" aria-pressed={followedOnly} className={`ui-tab px-3 ${followedOnly ? "ui-tab-active" : "ui-tab-idle"}`}
              onClick={() => updateListState({ follow: "1" })}>{t("フォロー中")}</button>
          </fieldset>}
          {tab === "morning" && official.error && <p role="alert" className="mb-3 text-sm text-amber-900">{t(official.error)}</p>}
          <section aria-label={t("スキー場一覧")}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold tracking-tight">{allRegions ? t("全エリアのスキー場") : selectedRegion ? t("{region}のスキー場", { region: regionName(selectedRegion) }) : t("スキー場")}</h2>
                {(allRegions || selectedRegion) && <p className="mt-1 text-xs text-slate-500">{visibleResorts.length} / {resorts.length}{t("スキー場 ·")} {tab === "morning" ? t("公式情報") : t("ユーザー現地投稿（無料公開）")}</p>}
              </div>
              {master.data && (allRegions || selectedRegion) && tab === "live" && (
                <fieldset className="rounded-xl border border-slate-200 bg-white p-1">
                  <legend className="sr-only">{t("並び順")}</legend>
                  <div className="flex gap-1">
                    {([["kana", t("五十音順")], ["latest", t("最新投稿順")]] as const).map(([value, label]) => (
                      <button key={value} type="button" aria-pressed={sortOrder === value}
                        disabled={value === "latest" && (postsLoading || !!postsError)} onClick={() => updateListState({ sort: value })}
                        className={`min-h-11 rounded-lg px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${sortOrder === value ? "bg-brand text-white" : "text-slate-600 hover:bg-brand-soft"}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
            {tab === "live" && <p className="mb-2 text-[10px] text-slate-500">{t("各エリア内の最新投稿順：ユーザー投稿日時順（公式発表順ではありません）")}</p>}
            {tab === "live" && sortOrder === "latest" && postsLoading && <p role="status" className="mb-3 text-xs text-slate-600">{t("最新投稿順を読み込んでいます…")}</p>}
            {tab === "live" && sortOrder === "latest" && postsError && <p className="mb-3 text-xs text-amber-900">{t("最新投稿順を取得できないため、五十音順で表示しています。")}</p>}
            {reactions.failed && <p role="status" className="mb-2 text-xs text-slate-600">{t("いいねを読み込めませんでした。")}</p>}
            {postsError && <p role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{t(postsError)}</p>}
            {master.data && (allRegions || selectedRegion) && !resorts.length && <p className="text-sm text-slate-600">{t("このエリアには現在投稿できるスキー場がありません。")}</p>}

            {followedOnly && matchingResorts.length > 0 && postsLoading &&
              <p role="status" className="mb-4 text-sm">{t("読み込み中…")}</p>}
            {followedOnly && matchingResorts.length > 0 && !postsLoading && !postsError && !visibleResorts.length &&
              <p role="status" className="ui-card mb-4 p-5 text-sm">{t("この条件に一致するフォロー中の投稿はまだありません。")}</p>}
            {resorts.length > 0 && !matchingResorts.length && <p role="status" className="ui-card mb-4 p-5 text-sm">{t("検索に一致するスキー場がありません。検索語を変更してください。")}</p>}
            {groups.map(({ region, resorts: inRegion }) => {
              const visible = inRegion.filter((resort) => visibleResorts.includes(resort));
              if (!visible.length) return null;
              return <section key={region.code} aria-label={t("{region}の一覧", { region: regionName(region) })} className="mb-6">
                <h3 className="mb-3 font-bold">{regionName(region)}{preferences.codes.includes(region.code) && <span className="ml-2 text-xs font-normal text-brand">{t("登録エリア")}</span>}</h3>
                <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {visible.map((resort) => tab === "morning"
                    ? <MorningResortCard key={resort.name} resort={resort} returnTo={returnTo} condition={official.rows.find((row) => row.resort_id === resort.id)} now={official.now} loading={official.loading} />
                    : <ResortLiveCard key={resort.name} resort={resort} returnTo={returnTo} summary={summaries.get(resort.name)} postsLoading={postsLoading} postsError={postsError}
                      authors={reactions.authors} reactions={reactions.rows} onReaction={reactions.update} />)}
                </div>
              </section>;
            })}
          </section>
        </div>
        <p className="mt-8 text-center text-[11px] leading-relaxed text-slate-500">{t("公式発表とユーザー現地投稿は別の情報です。現地の投稿情報は無料で閲覧できます。")}</p>
      </div>
    </PageShell>
  );
}

export default function HomePage() {
  const { t } = useLanguage();
  return <Suspense fallback={<p role="status" className="ui-page p-6 text-slate-600">{t("読み込み中…")}</p>}><Home /></Suspense>;
}
