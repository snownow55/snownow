"use client";

import { useLanguage } from "@/components/language-provider";
import { resortSearchNames } from "@/lib/i18n/place-names";
import Link from "next/link";
import { useState } from "react";
import { useLocalDemoPosts } from "./local-post-store";
import { DemoPostForm } from "./post-form";
import { OfficialConditions, OfficialConditionsSection } from "@/components/official-conditions";
import { useRouter, useSearchParams } from "next/navigation";
import { RESORT_READINGS } from "@/lib/resort-sort";
import { formatPostDate } from "@/lib/post-date";
import { DEMO_REGION_CODE, sortDemoResorts, demoListUrl, type DemoCatalog, type DemoPost } from "@/lib/demo/data";

function Metrics({ post }: { post: DemoPost }) {
  const { t } = useLanguage();
  return <dl className="grid grid-cols-2 gap-2 text-xs">
    {[["ゲレンデ内の位置", post.area], ["雪質", post.snowType], ["営業開始後の降雪", post.snowfall], ["荒れ具合", post.roughness], ["混雑", post.crowd]].map(([label, value]) => (
      <div key={label} className="rounded-lg bg-brand-soft p-2"><dt className="text-[10px] text-slate-600">{t(label)}</dt><dd className="mt-1 font-semibold">{t(value)}</dd></div>
    ))}
  </dl>;
}
function normalize(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("ja").replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60));
}

export function DemoExplorer({ catalog, detailName }: { catalog: DemoCatalog; detailName?: string }) {
  const { locale, t, resortName, regionName } = useLanguage();
  const params = useSearchParams();
  const router = useRouter();
  const local = useLocalDemoPosts(catalog.resorts);
  const allPosts = [...catalog.posts, ...local.posts];
  const [composing, setComposing] = useState(() => params.get("compose") === "1");
  const isLocal = (post: DemoPost) => "localId" in post;
  const postDate = (post: DemoPost) => isLocal(post)
    ? new Intl.DateTimeFormat(locale, { timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(post.createdAt))
    : formatPostDate(post.createdAt, locale);
  const tab = params.get("tab") === "live" ? "live" : "morning";
  const sort = params.get("sort") === "latest" ? "latest" : "kana";
  const search = (params.get("search") ?? "").slice(0, 200);
  const resort = catalog.resorts.find((item) => item.name === detailName);
  const resolveRegion = (value: string) => value === "all" || catalog.regions.some((item) => item.code === value) ? value : DEMO_REGION_CODE;
  const regionCode = resolveRegion(params.get("region") ?? resort?.region_code ?? DEMO_REGION_CODE);
  const selectedRegion = catalog.regions.find((item) => item.code === regionCode);
  const detailRegion = catalog.regions.find((item) => item.code === resort?.region_code);
  const regionLabel = selectedRegion ? regionName(selectedRegion) : t("北海道全域");
  const home = demoListUrl(tab, search, sort, regionCode);
  function update(changes: { tab?: string; search?: string; sort?: string; region?: string }) {
    const current = new URLSearchParams(window.location.search);
    window.history.replaceState(null, "", demoListUrl(changes.tab ?? current.get("tab") ?? "morning", changes.search ?? current.get("search") ?? "", changes.sort ?? current.get("sort") ?? "kana", resolveRegion(changes.region ?? current.get("region") ?? DEMO_REGION_CODE)));
  }
  if (detailName && resort) {
    const posts = allPosts.filter((post) => post.resort === resort.name).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    return <main className="mx-auto max-w-2xl px-4 py-6">
      <Link href={home} className="inline-flex min-h-11 items-center text-sm font-semibold text-brand">{t("← デモのスキー場一覧")}</Link>
      <h1 className="mt-4 text-2xl font-bold break-words">{resortName(resort)}</h1>
      <p className="mt-2 text-sm text-slate-600">{detailRegion && regionName(detailRegion)} · {posts.length ? t("デモ投稿・全{count}件", { count: posts.length }) : t("デモ投稿なし")}</p>
      <OfficialConditionsSection />
      {local.error && <p role="alert" className="ui-error">{t(local.error)}</p>}
      <button className="ui-primary my-3 w-full" onClick={() => setComposing(!composing)}>{t(composing ? "入力欄を閉じる" : "投稿を体験する")}</button>
      {composing && <DemoPostForm key={resort.name} resort={resort} resorts={catalog.resorts} save={local.save} blocked={!!local.error} onSaved={() => {
        setComposing(false);
        router.push(demoListUrl("live", resort.display_name, "latest", resort.region_code));
      }} />}
      {posts.length ? <>
      <p className="my-4 text-xs leading-relaxed text-slate-600">{t("固定日の架空サンプルと、このブラウザの体験投稿を古い時刻から順に表示します。編集・削除・外部公開はできません。")}</p>
      <ol aria-label={t("デモ投稿の時系列")} className="space-y-4">
        {posts.map((post, index) => <li key={"localId" in post ? String(post.localId) : post.createdAt}>
          <article className="ui-card p-4" aria-label={t(isLocal(post) ? "体験投稿" : "サンプル") + (index + 1)}>
            <h2 className="mb-3 font-bold"><time dateTime={post.createdAt}>{postDate(post)}</time><span className="ml-2 text-xs text-accent">{t(isLocal(post) ? "体験投稿・このブラウザのみ" : "架空の投稿")}</span></h2>
            <Metrics post={post} />
            <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{post.comment}</p>
          </article>
        </li>)}
      </ol>
      </> : <div className="ui-card my-5 p-5">
        <h2 className="font-bold">{t("デモ投稿なし")}</h2>
        <p className="mt-2 text-sm leading-relaxed">{t("このスキー場のサンプル投稿は用意していません。実際の投稿状況・営業状況を示すものではありません。")}</p>
      </div>}
      <Link href={home} className="ui-secondary mt-6 w-full">{t("一覧に戻って比較する")}</Link>
    </main>;
  }

  const postsByName = new Map(catalog.resorts.map((item) => [item.name, allPosts.filter((post) => post.resort === item.name).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))]));
  const resortsInRegion = catalog.resorts.filter((item) => regionCode === "all" || item.region_code === regionCode);
  const resorts = sortDemoResorts(resortsInRegion, allPosts, tab === "live" ? sort : "kana").filter((item) => [item.name, item.display_name, ...resortSearchNames(item.name), RESORT_READINGS[item.name] ?? ""].some((name) => normalize(name).includes(normalize(search.trim()))));
  return <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
    <h1 className="text-xl font-bold">{t("{region}のスキー場を比較", { region: regionLabel })}</h1>
    <p className="mt-2 text-xs text-slate-600">{t("北海道{regions}エリア・{resorts}スキー場 · 架空投稿{posts}件は旭川・富良野のみ", { regions: catalog.regions.length, resorts: catalog.resorts.length, posts: catalog.posts.length })}</p>
    {local.error && <p role="alert" className="ui-error">{t(local.error)}</p>}
    <div role="tablist" aria-label={t("デモ情報の種類")} className="my-4 grid grid-cols-2 gap-2 rounded-xl bg-white p-2">
      {([["morning", "朝のコンディション"], ["live", "ゲレンデの今"]] as const).map(([value, label]) => <button key={value} id={`demo-tab-${value}`} role="tab" aria-selected={tab === value} aria-controls="demo-panel" tabIndex={tab === value ? 0 : -1}
        onClick={() => update({ tab: value })}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? "morning" : event.key === "End" ? "live" : tab === "morning" ? "live" : "morning";
          update({ tab: next }); document.getElementById(`demo-tab-${next}`)?.focus();
        }} className={`min-h-12 rounded-lg px-2 py-3 text-xs font-bold sm:text-sm ${tab === value ? "bg-brand text-white" : "text-brand hover:bg-brand-soft"}`}>{t(label)}</button>)}
    </div>
    <div id="demo-panel" role="tabpanel" aria-labelledby={`demo-tab-${tab}`}>
      <p className="mb-4 text-xs leading-relaxed text-slate-600">{t(tab === "morning" ? "公式情報の表示イメージです。取得連携は未実装のため、公式の新雪量・雪質・積雪量・気温は未取得です。" : "現地投稿の表示イメージです。ログインや閲覧チケットなしで、すべての架空サンプルを比較できます。")}</p>
      <section aria-label={t("デモのエリア選択")} className="mb-4 rounded-2xl border border-brand/15 bg-white p-2 md:p-4">
        <div className="md:hidden">
          <label htmlFor="demo-region" className="sr-only">{t("地域を選択")}</label>
          <select id="demo-region" value={regionCode} className="ui-input text-sm font-semibold text-brand" onChange={(event) => update({ region: event.target.value })}>
            <option value="all">{t("北海道全域（全エリア）")}</option>
            {catalog.regions.map((item) => <option key={item.code} value={item.code}>{regionName(item)}</option>)}
          </select>
        </div>
        <div className="hidden grid-cols-5 gap-2 md:grid">
          {[{ code: "all", name: "北海道全域" }, ...catalog.regions].map((item) => <button key={item.code} aria-pressed={regionCode === item.code} onClick={() => update({ region: item.code })}
            className={`ui-tab ${regionCode === item.code ? "ui-tab-active" : "ui-tab-idle"}`}>{item.code === "all" ? t("北海道全域") : regionName(item)}</button>)}
        </div>
      </section>
      <label htmlFor="demo-search" className="mb-2 block text-xs font-semibold text-brand">{t("スキー場名で検索")}</label>
      <input id="demo-search" type="search" value={search} maxLength={200} placeholder={t("名前・読み仮名")} className="ui-input" onChange={(event) => update({ search: event.target.value })} />
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-600">{resorts.length} / {resortsInRegion.length} {t("スキー場")}</p>
        {tab === "live" ? <fieldset className="flex gap-1 rounded-lg bg-white p-1"><legend className="sr-only">{t("並び順")}</legend>
          {([["kana", "五十音順"], ["latest", "最新投稿順"]] as const).map(([value, label]) => <button key={value} onClick={() => update({ sort: value })} aria-pressed={sort === value} className={`min-h-11 rounded-lg px-3 text-xs font-semibold ${sort === value ? "bg-brand text-white" : "text-brand"}`}>{t(label)}</button>)}
        </fieldset> : <p className="text-xs text-slate-600">{t("五十音順")}</p>}
      </div>
      {!resorts.length && <p role="status" className="ui-card p-5 text-sm">{t("検索に一致するスキー場がありません。")}</p>}
      <section aria-label={t("デモのスキー場一覧")} className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {resorts.map((item) => {
          const posts = postsByName.get(item.name)!;
          const latest = posts[0];
          const href = `/demo/resort/${encodeURIComponent(item.name)}?${home.split("?")[1]}`;
          return <article key={item.name} aria-label={resortName(item)} className="ui-card min-w-0 p-4">
            <p className="mb-1 text-[10px] font-semibold text-accent">{t(tab === "morning" ? "公式情報の枠・取得未実装" : latest ? (isLocal(latest) ? "体験投稿・このブラウザのみ" : "架空の現地サンプル") : "施設名の掲載のみ")}</p>
            <h2 className="mb-3 text-base font-bold break-words">{resortName(item)}</h2>
            {tab === "morning" ? <OfficialConditions /> : latest ? <>
              <p className="mb-3 text-xs text-slate-600">{t(isLocal(latest) ? "体験投稿日時：" : "最新サンプル：")}<time dateTime={latest.createdAt}>{postDate(latest)}</time></p>
              <Metrics post={latest} />
              <p className="mt-3 break-words text-xs leading-relaxed">{latest.comment}</p>
            </> : <p className="rounded-lg bg-brand-soft p-3 text-xs text-slate-600">{t("デモ投稿なし")}</p>}
            {tab === "morning" && !latest && <p className="mt-3 text-xs text-slate-600">{t("デモ投稿なし")}</p>}
            <Link href={href} className="ui-primary mt-4 w-full text-xs">{t(tab === "morning" ? "今のゲレンデコンディションを見る" : "詳細を見る")}</Link>
            <Link href={`${href}&compose=1`} className="ui-secondary mt-2 w-full text-xs">{t("投稿を体験する")}</Link>
          </article>;
        })}
      </section>
    </div>
    <p className="mt-6 text-xs leading-relaxed text-slate-600">{t("体験投稿はこのブラウザのlocalStorageにのみ保存され、他の利用者には公開されません。固定サンプル・体験投稿は、公式発表・実際のユーザー投稿・有料閲覧権とは接続していません。")}</p>
  </main>;
}
