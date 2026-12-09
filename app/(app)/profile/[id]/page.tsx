"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useLanguage } from "@/components/language-provider";
import { PersonSilhouette } from "@/components/post-author";
import { FollowProfileControls } from "@/components/snow-follows";
import { PageShell } from "@/components/ui";
import { supabase } from "@/lib/supabase";

type PublicProfile = { nickname: string; avatar_jpeg: string | null; day_count?: number; post_count?: number; like_count?: number; bio?: string };

export default function PublicProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { user, loading } = useAuth();
  const { t, locale } = useLanguage();
  const memberId = user && !user.is_anonymous ? user.id : null;
  const valid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
  const scope = memberId && valid ? memberId + ":" + id : null;
  const [result, setResult] = useState<{ scope: string; profile: PublicProfile | null; failed: boolean }>();

  useEffect(() => {
    if (!supabase || !scope) return;
    const controller = new AbortController();
    const client = supabase;
    const params = { p_profile: id };
    void (async () => {
      const details = await client.rpc("public_snow_profile_details", params).abortSignal(controller.signal);
      const summary = details.error?.code === "PGRST202"
        ? await client.rpc("public_snow_profile_summary", params).abortSignal(controller.signal)
        : details;
      const { data, error } = summary.error?.code === "PGRST202"
        ? await client.rpc("public_snow_profile", params).abortSignal(controller.signal)
        : summary;
      if (!controller.signal.aborted) setResult({ scope, profile: data?.[0] ?? null, failed: !!error });
    })().catch(() => {
      if (!controller.signal.aborted) setResult({ scope, profile: null, failed: true });
    });
    return () => controller.abort();
  }, [id, scope]);

  const current = result?.scope === scope ? result : undefined;
  const profile = current?.profile;
  return <PageShell className="px-5 py-8">
    <section className="ui-card mx-auto max-w-md space-y-4 p-5">
      <h1 className="text-2xl font-bold">{t("公開プロフィール")}</h1>
      {loading || (scope && !current) ? <p role="status">{t("読み込み中…")}</p>
        : !memberId ? <Link className="ui-primary" href={"/login?next=" + encodeURIComponent(valid ? "/profile/" + id : "/me")}>{t("ログイン")}</Link>
        : current?.failed ? <p role="alert">{t("プロフィールを読み込めませんでした。")}</p>
        : !profile ? <p>{t("このプロフィールは表示できません。")}</p>
        : <>
        <div className="flex items-center gap-4">
          <span className="grid size-[72px] shrink-0 place-items-center rounded-full bg-brand-soft text-brand">
            {profile.avatar_jpeg
              ? <Image src={profile.avatar_jpeg} alt="" width={72} height={72} unoptimized className="size-[72px] rounded-full object-cover" />
              : <PersonSilhouette size={38} />}
          </span>
          <p className="font-bold wrap-anywhere">{profile.nickname || t("SNOW VIKING会員")}</p>
        </div>
        <FollowProfileControls key={scope} profileId={id} />
        {profile.bio?.trim() && <div className="space-y-1">
          <h2 className="text-sm font-semibold">{t("自己紹介")}</h2>
          <p className="whitespace-pre-wrap wrap-anywhere text-sm">{profile.bio}</p>
        </div>}
        {profile.day_count === undefined ? <p role="status">{t("集計を読み込めませんでした。")}</p> : <div>
          <h2 className="mb-2 font-bold">{t("今シーズン")}</h2>
          <dl className="grid grid-cols-3 gap-2 text-center">
            {([["滑走日数", profile.day_count], ["投稿数", profile.post_count], ["獲得いいね数", profile.like_count]] as const).map(([label, count]) =>
              <div key={label} className="rounded-lg bg-brand-soft px-1 py-3">
                <dt className="text-xs">{t(label)}</dt>
                <dd className="mt-1 text-2xl font-bold">{new Intl.NumberFormat(locale).format(count ?? 0)}</dd>
              </div>)}
          </dl>
        </div>}
        </>}
    </section>
  </PageShell>;
}
