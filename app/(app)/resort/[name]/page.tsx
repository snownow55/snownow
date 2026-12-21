"use client";
import { formatPostAge } from "@/lib/post-date";
import { useLanguage } from "@/components/language-provider";
import { useAuth } from "@/components/auth-provider";
import { PostSafetyActions } from "@/components/content-safety";
import { useContentSafetyRevision } from "@/lib/use-content-safety";
import { PostAuthorLabel } from "@/components/post-author";
import { PostLike, usePostReactions } from "@/components/post-like";
import { OwnerPostActions } from "@/components/owner-post-actions";
import { safeHomeReturn } from "@/lib/home-return";
import { PrototypeNotice } from "@/components/prototype-notice";
import { OfficialConditionsSection } from "@/components/official-conditions";
import { PageShell } from "@/components/ui";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { usePostDay } from "@/lib/use-post-day";
import { useOfficialConditions } from "@/lib/use-official-conditions";
import { POST_DAY_MS } from "@/lib/post-date";
import { useResortMaster } from "@/lib/use-resort-master";
import { postUrl, regionUrl } from "@/lib/resort-master";
type SnowPost = {
  id: number;
  resort: string;
  area: string;
  snowType: string;
  snowfall: string;
  roughness: string;
  crowd: string;
  comment: string;
  createdAt: string;
  updatedAt: string | null;
};

function ResortPageContent() {
  const { t, locale, resortName: displayResort, regionName } = useLanguage();
  const searchParams = useSearchParams();
  const postDay = usePostDay();
  const safetyRevision=useContentSafetyRevision();
  const { user, loading: authLoading } = useAuth();
  const scope=`${user?.id??"anonymous"}:${safetyRevision}`;
  const [revision,setRevision]=useState(0);
  const [ownership,setOwnership]=useState<{userId:string;ids:number[];guests:number[]}|null>(null);
  useEffect(()=>{
    if(authLoading) return;
    let active=true;
    const loadIds = async (guest: boolean): Promise<number[]> => {
      const response = await fetch(guest ? "/api/guest/posts" : "/api/posts/manage", {
        cache: "no-store",
        headers: guest ? { "x-guest-status": window.location.origin, "x-guest-owner": "1" } : {},
      });
      const result = response.ok ? await response.json() : null;
      return Array.isArray(result?.ids) ? result.ids : [];
    };
    Promise.all([user ? loadIds(false).catch(() => []) : [],
      !user || user.is_anonymous ? loadIds(true).catch(() => []) : []]).then(([ids, guests]) => {
      if (active) setOwnership({ userId: user?.id ?? "guest", ids: [...ids, ...guests], guests });
    });
    return ()=>{active=false;};
  },[user,revision,authLoading]);
  const { name: segment } = useParams<{ name: string }>();
  let resortName = "";
  try { resortName = decodeURIComponent(segment); } catch { /* Invalid URL: no master match. */ }
  const master = useResortMaster();
  const resort = master.data?.resorts.find((item) => item.name === resortName);
  const region = master.data?.regions.find((item) => item.code === resort?.region_code);
  const canonicalName = resort?.name;
  const official = useOfficialConditions(!!resort?.is_active);
  const returnTo = safeHomeReturn(searchParams.get("returnTo")) ?? (resort ? regionUrl(resort.region_code) : "/");

  const [postState, setPostState] = useState<{ scope: string; name: string; day: number; posts: SnowPost[]; error: string }>({ scope: "", name: "", day: 0, posts: [], error: "" });
  const posts = postState.scope === scope && postState.name === canonicalName && postState.day === postDay ? postState.posts : [];
  const postsLoading = postState.scope !== scope || postState.name !== canonicalName || postState.day !== postDay;
  const postsError = postState.scope === scope && postState.name === canonicalName && postState.day === postDay ? postState.error : "";

 useEffect(() => {
  if (!canonicalName || !postDay) return;
  let active = true;
  async function loadPosts() {
    if (!supabase) throw new Error("Unavailable");
    const { data, error } = await supabase
      .from("snow_posts")
      .select("id,resort,area,snow_type,snowfall,roughness,crowd,comment,created_at,updated_at")
      .eq("resort", canonicalName)
      .gte("created_at", new Date(postDay).toISOString())
      .lt("created_at", new Date(postDay + POST_DAY_MS).toISOString())
      .order("created_at", { ascending: false });

    if (error || !Array.isArray(data)) throw new Error("Post read failed");

    const formattedPosts: SnowPost[] = data.map((post) => ({
      id: post.id,
      resort: post.resort,
      area: post.area,
      snowType: post.snow_type,
      snowfall: post.snowfall,
      roughness: post.roughness,
      crowd: post.crowd,
      comment: post.comment,
      createdAt: post.created_at,
      updatedAt: post.updated_at ?? null,
    }));

    if (active) setPostState({ scope, name: canonicalName!, day: postDay, posts: formattedPosts, error: "" });
  }

  loadPosts().catch(() => {
    if (active) setPostState({ scope, name: canonicalName, day: postDay, posts: [], error: "投稿情報を取得できませんでした。" });
  });
  return () => { active = false; };
}, [canonicalName, revision, postDay, scope]);

  const reactions = usePostReactions(posts.map((post) => post.id), user?.id ?? "", revision);

  if (master.loading) return <p role="status" className="p-6">{t("スキー場を読み込んでいます…")}</p>;
  if (master.error) return <PageShell className="p-6">
    <p role="alert" className="ui-error">{t(master.error)}</p>
    <button className="min-h-11 py-3 text-brand" onClick={master.retry}>{t("再読み込み")}</button>
    <Link className="block py-3 text-brand" href={returnTo}>{t("スキー場一覧へ戻る")}</Link>
  </PageShell>;
  if (!resort) return <PageShell className="p-6">
    <h1 className="text-xl font-bold">{t("指定されたスキー場が見つかりません")}</h1>
    <Link className="block py-3 text-brand" href={returnTo}>{t("スキー場一覧へ戻る")}</Link>
  </PageShell>;

  return (
    <PageShell>
      <div className="mx-auto max-w-md px-5 py-8">

        <Link
          href={returnTo}
          className="text-sm font-semibold text-brand"
        >
          {t("← スキー場一覧")}
        </Link>

        <header className="mb-8 mt-6">

          <h1 className="text-3xl font-bold break-words">
            {displayResort(resort)}
          </h1>

          <p className="mt-2 text-sm text-slate-600">
            {region && regionName(region)}{t("・ユーザーの現地投稿")}
          </p>
        </header>

        <PrototypeNotice />

        <OfficialConditionsSection condition={official.rows.find(row => row.resort_id === resort?.id)} now={official.now} loading={official.loading} error={official.error} />

        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">
            {t("最新投稿")}
          </h2>

          <span className="text-xs text-slate-500">
            {posts.length}{t("件")}
          </span>
        </div>

        {reactions.failed && <p role="status" className="text-xs">{t("いいねを読み込めませんでした。")}</p>}
        {postsLoading ? <p role="status">{t("投稿情報を読み込んでいます…")}</p> : postsError ? <p role="alert" className="ui-error">{t(postsError)}</p> : posts.length === 0 ? (
          <div className="ui-card p-6 text-center">
            <p className="font-semibold">
              {t("まだ投稿がありません")}
            </p>

            <p className="mt-2 text-sm text-slate-600">
              {t("現地から最初の速報を投稿しよう")}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {posts.map((post) => {
              const author = reactions.authors.get(post.id);
              const reaction = reactions.rows.get(post.id);
              return (
              <article
                key={post.id}
                className="ui-card p-5"
              >
                {post.updatedAt && <p className="text-xs text-slate-500">{t("編集済み")}</p>}
                <div className="mb-4 flex items-start justify-between">
                  <div>
                    <p className="font-bold">
                      {t(post.area)}
                    </p>
                    {author && <PostAuthorLabel author={author} />}

                    <p className="mt-1 text-xs text-slate-500">
                      {formatPostAge(post.createdAt, undefined, locale)}
                    </p>
                  </div>

                </div>

                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-600">
                      {t("雪質")}
                    </span>
                    <span>{t(post.snowType)}</span>
                  </div>

                  <div className="flex justify-between">
                    <span className="text-slate-600">
                      {t("営業開始後の降雪")}
                    </span>
                    <span>{t(post.snowfall)}</span>
                  </div>

                  <div className="flex justify-between">
                    <span className="text-slate-600">
                      {t("荒れ具合")}
                    </span>
                    <span>{t(post.roughness)}</span>
                  </div>

                  <div className="flex justify-between">
                    <span className="text-slate-600">
                      {t("混雑")}
                    </span>
                    <span>{t(post.crowd)}</span>
                  </div>
                </div>

                {post.comment && (
                  <div className="mt-4 rounded-xl bg-brand-soft p-3">
                    <p className="text-sm text-slate-600">
                      「{post.comment}」
                    </p>
                  </div>
                )}
                {reaction && <PostLike reaction={reaction} onSaved={reactions.update} />}
                <PostSafetyActions postId={post.id} isOwn={ownership?.userId===(user?.id ?? "guest") && ownership.ids.includes(post.id)} />
                {ownership?.userId===(user?.id ?? "guest") && ownership.ids.includes(post.id) && <OwnerPostActions guest={ownership.guests.includes(post.id)} key={`${user?.id}:${post.id}:${post.updatedAt}`} id={post.id} initial={{area:post.area,snow_type:post.snowType,snowfall:post.snowfall,roughness:post.roughness,crowd:post.crowd,comment:post.comment}} onChanged={()=>setRevision(v=>v+1)}/>}
              </article>
            ); })}
          </div>
        )}

        {resort.is_active ? <Link
          href={postUrl(resort.name, resort.region_code, "detail")}
      
          className="ui-primary mt-6 w-full"
        >
          {t("＋ このスキー場の情報を投稿")}
        </Link> : <p role="status" className="mt-6 ui-error">{t("現在はこのスキー場への投稿を受け付けていません。")}</p>}
      </div>
    </PageShell>
  );
}

export default function ResortPage() {
  const { t } = useLanguage();
  return <Suspense fallback={<p role="status" className="p-6">{t("スキー場を読み込んでいます…")}</p>}><ResortPageContent /></Suspense>;
}
