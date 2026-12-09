"use client";

import Link from "next/link";
import { PersonSilhouette } from "./post-author";
import Image from "next/image";
import { useRef, useState, type FormEvent } from "react";
import { useLanguage } from "@/components/language-provider";
import { supabase } from "@/lib/supabase";

export type Profile = { nickname: string; avatar_jpeg: string | null; is_public?: boolean; public_id?: string; bio?: string };

export function readProfile(row: Profile): Profile {
  return { nickname: row.nickname, avatar_jpeg: row.avatar_jpeg, is_public: row.is_public, public_id: row.public_id, bio: row.bio };
}

async function profileImage(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) throw new Error();
  const image = await createImageBitmap(file);
  try {
    const size = Math.min(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context || !size) throw new Error();
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 128, 128);
    context.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 128, 128);
    const jpeg = canvas.toDataURL("image/jpeg", 0.76);
    if (!jpeg.startsWith("data:image/jpeg;base64,/9j/") || jpeg.length > 65536) throw new Error();
    return jpeg;
  } finally {
    image.close();
  }
}

export function MyProfile({ userId, profile, loadFailed, onSaved }: {
  userId: string; profile?: Profile; loadFailed: boolean; onSaved: (profile: Profile) => void;
}) {
  const { t } = useLanguage();
  const picker = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Profile>();
  const [editingNickname, setEditingNickname] = useState(false);
  const [converting, setConverting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [pendingVisibility, setPendingVisibility] = useState<boolean>();
  const [visibilityError, setVisibilityError] = useState(false);
  const busy = converting || saving || pendingVisibility !== undefined;
  const bioLength = [...(draft?.bio ?? "")].length;
  const shown = draft ?? profile;

  async function preview(file?: File) {
    if (!file || !profile || busy) return;
    setConverting(true);
    setNotice("");
    try {
      const avatar_jpeg = await profileImage(file);
      setDraft((previous) => ({ ...(previous ?? profile), avatar_jpeg }));
    } catch {
      setNotice("プロフィール画像を読み込めませんでした。");
    } finally {
      setConverting(false);
    }
  }

  function closeEditor() {
    setDraft(undefined);
    setEditingNickname(false);
    setNotice("");
  }

  async function saveVisibility(is_public: boolean) {
    if (!profile || !supabase || busy || is_public === profile.is_public) return;
    setPendingVisibility(is_public);
    setVisibilityError(false);
    try {
      const { data, error } = await supabase.from("user_profiles")
        .upsert({ user_id: userId, is_public }, { onConflict: "user_id", defaultToNull: false })
        .select("*").single();
      if (error || !data || data.is_public !== is_public) throw new Error();
      onSaved(readProfile(data));
    } catch {
      setVisibilityError(true);
    } finally {
      setPendingVisibility(undefined);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !supabase || busy || bioLength > 200) return;
    const updated = {
      user_id: userId,
      avatar_jpeg: draft.avatar_jpeg,
      ...(editingNickname ? { nickname: draft.nickname.trim(), bio: draft.bio } : {}),
    };
    setSaving(true);
    setNotice("");
    try {
      const { data, error } = await supabase.from("user_profiles").upsert(updated, { defaultToNull: false }).select("*").single();
      if (error?.code === "22023") { setNotice("自己紹介の内容を見直してください。"); return; }
      if (error || !data) throw new Error();
      onSaved(readProfile(data));
      closeEditor();
      setNotice("プロフィールを保存しました。");
    } catch {
      setNotice("プロフィールを保存できませんでした。");
    } finally {
      setSaving(false);
    }
  }

  return <header className="ui-card space-y-4 p-4">
    <div className="flex items-center gap-4">
      <button type="button" aria-label={t("プロフィール画像を選択")} disabled={!profile || busy}
        className="relative grid size-[72px] shrink-0 place-items-center rounded-full bg-brand-soft text-brand ring-1 ring-brand/20 enabled:hover:ring-2 disabled:cursor-not-allowed"
        onClick={() => picker.current?.click()}>
        {shown?.avatar_jpeg
          ? <Image src={shown.avatar_jpeg} alt="" width={72} height={72} unoptimized className="size-[72px] rounded-full object-cover" />
          : <PersonSilhouette size={38} />}
        <span className="absolute -right-0.5 -bottom-0.5 grid size-7 place-items-center rounded-full border-2 border-white bg-brand text-white">
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
            <path d="M3 6h4l2-3h6l2 3h4v14H3z" />
            <circle cx="12" cy="13" r="3" />
          </svg>
        </span>
      </button>
      <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          void preview(file);
        }} />
      <div className="min-w-0">
        <h1 className="text-2xl font-bold">{t("マイページ")}</h1>
        {profile?.nickname && <p className="wrap-anywhere">{profile.nickname}</p>}
        {profile && !editingNickname && <button type="button" className="ui-secondary mt-2 text-sm" disabled={busy}
          onClick={() => { setDraft((previous) => previous ?? profile); setEditingNickname(true); setNotice(""); }}>
          {t("プロフィールを編集")}
        </button>}
      </div>
    </div>

    {profile?.bio?.trim() && <div className="space-y-1">
      <h2 className="text-sm font-semibold">{t("自己紹介")}</h2>
      <p className="whitespace-pre-wrap wrap-anywhere text-sm">{profile.bio}</p>
    </div>}
    {profile?.is_public !== undefined && <div className="space-y-1 border-t border-brand/15 pt-3">
      <label className="flex min-h-11 items-center gap-3 font-semibold">
        <input type="checkbox" checked={pendingVisibility ?? profile.is_public} disabled={busy}
          aria-describedby="profile-visibility-help" onChange={(event) => void saveVisibility(event.target.checked)} />
        {t("プロフィールを公開する")}
      </label>
      <p id="profile-visibility-help" className="text-sm text-slate-600">
        {t("公開すると、他の会員に名前・画像・自己紹介・今シーズンの集計が表示されます。非公開は自分だけに表示されます。")}
      </p>
      {pendingVisibility !== undefined && <p role="status" className="text-sm">{t("保存中…")}</p>}
      {visibilityError && <p role="alert" className="text-sm text-red-700">{t("公開設定を保存できませんでした。元の状態に戻しました。")}</p>}
    </div>}
    {profile?.is_public && profile.public_id && <Link href={"/profile/" + profile.public_id} className="inline-flex min-h-11 items-center text-sm text-brand underline">
      {t("公開プロフィールを見る")}
    </Link>}
    {!profile && <p role={loadFailed ? "alert" : "status"}>{t(loadFailed ? "プロフィールを読み込めませんでした。" : "読み込み中…")}</p>}
    {draft && <form onSubmit={save} className="space-y-3 border-t border-brand/15 pt-3">
      {draft.avatar_jpeg !== profile?.avatar_jpeg && <p className="text-sm font-semibold text-brand">{t("プロフィール画像のプレビュー")}</p>}
      {editingNickname && <label className="block text-sm">{t("ニックネーム")}
        <input name="nickname" className="ui-input" maxLength={30} value={draft.nickname} disabled={saving}
          onChange={(event) => setDraft({ ...draft, nickname: event.target.value })} />
      </label>}
      {editingNickname && draft.bio !== undefined && <div className="space-y-1">
        <label className="block text-sm">{t("自己紹介")}
          <textarea name="bio" rows={4} className="ui-input resize-y" value={draft.bio} disabled={saving}
            aria-describedby="profile-bio-help" aria-invalid={bioLength > 200}
            onChange={(event) => setDraft({ ...draft, bio: event.target.value })} />
        </label>
        <p id="profile-bio-help" className={bioLength > 200 ? "text-xs text-red-700" : "text-xs text-slate-600"}>
          {t("任意・{count}/200文字", { count: bioLength })}
          {bioLength > 200 && <> {t("自己紹介は200文字以内で入力してください。")}</>}
        </p>
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="ui-primary" disabled={busy || bioLength > 200}>{t(saving ? "保存中…" : "保存")}</button>
        <button type="button" className="ui-secondary" disabled={busy} onClick={closeEditor}>{t("キャンセル")}</button>
        {draft.avatar_jpeg && <button type="button" className="ui-secondary" disabled={busy}
          onClick={() => setDraft({ ...draft, avatar_jpeg: null })}>{t("画像を削除")}</button>}
      </div>
    </form>}
    {converting && <p role="status" className="text-sm">{t("読み込み中…")}</p>}
    {notice && <p role={notice === "プロフィールを保存しました。" ? "status" : "alert"} className="text-sm">{t(notice)}</p>}
  </header>;
}
