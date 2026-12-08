"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useLanguage } from "@/components/language-provider";
import { PersonSilhouette } from "@/components/post-author";
import { PageShell } from "@/components/ui";
import { supabase } from "@/lib/supabase";

type PublicProfile = { nickname: string; avatar_jpeg: string | null };

export default function PublicProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { user, loading } = useAuth();
  const { t } = useLanguage();
  const memberId = user && !user.is_anonymous ? user.id : null;
  const valid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
  const scope = memberId && valid ? memberId + ":" + id : null;
  const [result, setResult] = useState<{ scope: string; profile: PublicProfile | null }>();

  useEffect(() => {
    if (!supabase || !scope) return;
    const controller = new AbortController();
    void supabase.rpc("public_snow_profile", { p_profile: id }).abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ scope, profile: error ? null : data?.[0] ?? null });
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
        : !profile ? <p>{t("このプロフィールは表示できません。")}</p>
        : <div className="flex items-center gap-4">
          <span className="grid size-[72px] shrink-0 place-items-center rounded-full bg-brand-soft text-brand">
            {profile.avatar_jpeg
              ? <Image src={profile.avatar_jpeg} alt="" width={72} height={72} unoptimized className="size-[72px] rounded-full object-cover" />
              : <PersonSilhouette size={38} />}
          </span>
          <p className="font-bold wrap-anywhere">{profile.nickname || t("SNOW VIKING会員")}</p>
        </div>}
    </section>
  </PageShell>;
}
