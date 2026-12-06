"use client";
import { useLanguage } from "@/components/language-provider";

import { BlockedAuthors } from "@/components/content-safety";
import Link from "next/link";
import { useState } from "react";
import { PageShell } from "@/components/ui";
import { useResortMaster } from "@/lib/use-resort-master";
import { useRegionPreferences } from "@/lib/use-region-preferences";
import { normalizeRegionCodes, saveRegionPreferences, REGION_SAVE_ERROR } from "@/lib/region-preferences";
import type { Region } from "@/lib/resort-master";
import { supabase } from "@/lib/supabase";

function RegionEditor({ userId, regions, codes }: { userId: string; regions: Region[]; codes: string[] }) {
  const { t, regionName } = useLanguage();
  const [selected, setSelected] = useState(() => normalizeRegionCodes(codes, regions));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase || saving) return;
    setSaving(true);
    setMessage("");
    setError("");
    try {
      await saveRegionPreferences(supabase, userId, normalizeRegionCodes(selected, regions));
      setMessage("登録エリアを保存しました。");
    } catch { setError(REGION_SAVE_ERROR); }
    finally { setSaving(false); }
  }
  return <form onSubmit={save} className="ui-card mt-4 p-4">
    <fieldset disabled={saving}>
      <legend className="font-bold">{t("優先表示するエリア（複数選択可）")}</legend>
      <p className="my-2 text-sm text-slate-600">{t("朝のコンディションとゲレンデの今で優先表示します。その他のエリアも閲覧できます。未選択の場合は通常のエリア順で表示します。")}</p>
      {regions.map((region) => <label key={region.code} className="flex min-h-11 items-center gap-3">
        <input type="checkbox" checked={selected.includes(region.code)} onChange={(event) => {
          setSelected(event.target.checked ? [...selected, region.code] : selected.filter((code) => code !== region.code));
          setMessage("");
        }} />{regionName(region)}
      </label>)}
      <button className="ui-primary mt-4" type="submit">{saving ? t("保存中…") : t("登録エリアを保存")}</button>
    </fieldset>
    {message && <p role="status" className="mt-3 text-sm">{t(message)}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-amber-900">{t(error)}</p>}
  </form>;
}

export default function SettingsPage() {
  const { t } = useLanguage();
  const master = useResortMaster();
  const preferences = useRegionPreferences();
  return <PageShell><div className="mx-auto max-w-xl px-4 py-6">
    <h1 className="text-xl font-bold">{t("登録エリアの設定")}</h1>
    {preferences.loading ? <p role="status">{t("読み込み中…")}</p>
      : !preferences.user ? <p className="mt-4"><Link href="/login?next=%2Fsettings" className="text-brand underline">{t("ログインして登録エリアを設定")}</Link></p>
      : preferences.error ? <div role="alert"><p>{t(preferences.error)}</p><button className="ui-secondary" onClick={preferences.retry}>{t("再読み込み")}</button></div>
      : master.error ? <div role="alert"><p>{t(master.error)}</p><button className="ui-secondary" onClick={master.retry}>{t("再読み込み")}</button></div>
      : !master.data ? <p role="status">{t("エリアを読み込んでいます…")}</p>
      : <RegionEditor key={preferences.user.id} userId={preferences.user.id} regions={master.data.regions} codes={preferences.codes} />}
    <BlockedAuthors />
    <Link href="/" className="mt-4 inline-flex min-h-11 items-center text-brand underline">{t("一覧に戻る")}</Link>
  </div></PageShell>;
}
