"use client";
import { LiftStatus } from "./lift-status";
import { officialQualityLabel } from "@/lib/i18n/official-quality";
import { useLanguage } from "@/components/language-provider";

import { isCurrentOfficial, officialStatusLabel, type OfficialCondition } from "@/lib/official-conditions";

export function OfficialConditions({ condition, now, loading }: { condition?: OfficialCondition; now?: Date | null; loading?: boolean }) {
  const { t, locale } = useLanguage();
  const current = !!condition && !!now && isCurrentOfficial(condition, now);
  const status = loading && !condition ? "読み込み中…" : condition && !now ? "未取得" : officialStatusLabel(condition, now ?? new Date());
  const last24Hours = current && condition.snowfall_period === "24時間";
  const checkOnlySource = condition?.source_url === "https://www.bankei.co.jp/" || condition?.source_url === "https://www.gp-onuma.com/ski/";
  const checkOnly = current && checkOnlySource &&
    !condition.observed_at && !condition.published_at && condition.location_name?.includes("HP確認日");
  const tengu = current && condition.source_url === "https://tenguyama.ckk.chuo-bus.co.jp/";
  const moiwa = current && condition.source_url === "https://sapporo-moiwa.jp/skiareainformation/";
  const hinata = condition?.source_url === "https://x.com/hinata_ski" || condition?.source_url.startsWith("https://x.com/hinata_ski/status/");
  const fields: [string, string][] = [
    [last24Hours ? "24時間降雪量" : "新雪量", current && condition.new_snow_cm !== null
      ? last24Hours ? `${condition.new_snow_cm}cm` : t("新雪 +{snow}cm", { snow: condition.new_snow_cm })
      : "—"],
    ["積雪量", current && condition.snow_depth_cm !== null ? `${condition.snow_depth_cm}cm` : "—"],
    ["気温", current && condition.temperature_c !== null ? `${condition.temperature_c}℃` : "—"],
  ];
  if (tengu) {
    const base = condition.location_name?.match(/・山麓(\d+(?:\.\d+)?cm)・/)?.[1];
    const baseOnly = condition.location_name?.includes("積雪山麓");
    const depth = fields[1][1];
    fields.splice(1, 2, ["山頂積雪量", baseOnly ? "—" : depth],
      ["山麓積雪量", baseOnly ? depth : base ?? "—"], ["小樽市の気温（外部情報）", fields[2][1]]);
  }
  if (current && condition.official_snow_quality?.trim()) fields.push(["公式雪質", officialQualityLabel(locale, condition.official_snow_quality)]);
  const showTime = (time: string) => <time dateTime={time}>{new Date(time).toLocaleString(locale, { timeZone: "Asia/Tokyo" })}</time>;
  return <div role="group" aria-label={t("朝の公式情報")} aria-busy={loading || undefined}>
    {condition?.source_url === "https://www.rinyu.co.jp/kurodake/" && <LiftStatus />}
    {status && <p className="mb-2 text-xs text-slate-500">{t(status)}</p>}
    <dl className="grid grid-cols-2 gap-2">
      {fields.map(([label, value]) => <div key={label} className="min-w-0 rounded-lg bg-brand-soft px-3 py-2">
        <dt className="text-[10px] text-slate-600">{t(label)}</dt>
        <dd className="mt-1 text-sm font-semibold text-slate-600">{value}</dd>
      </div>)}
    </dl>
    {tengu && <p className="mt-2 text-[10px] text-slate-500">
      {t("観測日時・公式発表日時：不明")} · {t("気温の出典：")}
      <a href="https://openweathermap.org/" target="_blank" rel="noopener noreferrer" className="underline">OpenWeather</a>
    </p>}
    {checkOnly && <p className="mt-2 text-[10px] text-slate-500">
      {t("観測日時・公式発表日時：不明")}
    </p>}
    {current && !checkOnly && !tengu && !moiwa && <p className="mt-2 text-[10px] text-slate-500">{t("観測日：")}{condition.observation_date} · {condition.location_name && t(condition.location_name)}</p>}
    {current && condition.new_snow_cm !== null && condition.snowfall_period && !last24Hours && <p className="mt-1 text-[10px] text-slate-500">
      {t("新雪の観測期間：")}{t(condition.snowfall_period)}
    </p>}
    {current && condition.observed_at && (condition.source_url === "https://suntec.yubari-mountracey.com/weather_traffic_test/" ||
      condition.source_url === "https://www.rinyu.co.jp/kurodake/") &&
      <p className="mt-2 text-[10px] text-slate-500">{t("情報時刻：")}{showTime(condition.observed_at)}</p>}
    {current && condition.observed_at && condition.source_url === "https://asari-ski.com/" &&
      <p className="mt-2 text-[10px] text-slate-500">{t("日報記載時刻：")}{showTime(condition.observed_at)}</p>}
    {current && condition.observed_at && (hinata || condition.source_url === "https://haginoyama.com/" ||
      condition.source_url === "https://kurplazapirika.net/ski/" || condition.source_url === "https://orofure.web.fc2.com/gelande.html" ||
      condition.source_url === "https://asahidake.hokkaido.jp/ja/") &&
      <p className="mt-2 text-[10px] text-slate-500">{t("観測時刻：")}{showTime(condition.observed_at)}</p>}
    {current && condition.published_at && <p aria-label={t(moiwa ? "公式更新時刻：" : hinata ? "X投稿時刻：" : "公式情報の発表日時")} className="mt-2 text-[10px] text-slate-500">
      {t(moiwa ? "公式更新時刻：" : hinata ? "X投稿時刻：" : "公式発表時刻：")}{showTime(condition.published_at)}
    </p>}
    {current && condition.fetched_at && <p className="mt-1 text-[10px] text-slate-500">
      {t(tengu || checkOnlySource ? "公式HP確認時刻：" : "取得時刻：")}{showTime(condition.fetched_at)}
    </p>}
    {condition && <a href={condition.source_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-11 items-center text-xs text-brand underline">{t("公式情報を見る")}</a>}
  </div>;
}

export function OfficialConditionsSection({ condition, now, error, loading }: {
  condition?: OfficialCondition;
  now?: Date | null;
  error?: string;
  loading?: boolean;
} = {}) {
  const { t } = useLanguage();
  return <section aria-label={t("朝のコンディション（公式情報）")} className="ui-card my-5 p-4">
    <h2 className="mb-2 font-bold">{t("朝のコンディション（公式情報）")}</h2>
    {error ? <p role="alert" className="mb-3 text-xs text-red-700">{t(error)}</p>
      : !loading && !condition && <p className="mb-3 text-xs leading-relaxed text-slate-600">{t("公式情報は未取得です。現地投稿・架空サンプルからの補完は行っていません。")}</p>}
    <OfficialConditions condition={condition} now={now} loading={loading} />
  </section>;
}
