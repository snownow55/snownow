"use client";
import { useLanguage } from "@/components/language-provider";
import { PageShell } from "@/components/ui";

import { Suspense, useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { choices } from "@/lib/app-post-validation";
import { localPostingDeadline, postingStatus, remainingPostTime } from "@/lib/posting-limit";
import { canSubmitPost } from "@/lib/auth-policy";
import { useResortMaster } from "@/lib/use-resort-master";
import { postUrl, regionUrl } from "@/lib/resort-master";
import { AuthCaptcha, captchaSiteKey } from "@/components/auth-captcha";

import { postErrorMessage } from "@/lib/post-error";
function PostForm() {
  const { t, locale, regionName, resortName } = useLanguage();
  const router = useRouter();
  const { user, loading } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [selectionPending, startSelectionTransition] = useTransition();
  const [submitError, setSubmitError] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaAttempt, setCaptchaAttempt] = useState(0);
  const [postedAsGuest, setPostedAsGuest] = useState<string>();
  const guest = !user || user.is_anonymous;
  const [guestEnabled, setGuestEnabled] = useState(false);
  const guestUnavailable = guest && (!captchaSiteKey || !guestEnabled);
  const canStartGuest = guest && !guestUnavailable && !!captchaToken;
  const searchParams = useSearchParams();
  const master = useResortMaster();
  const requestedResort = searchParams.get("resort");
  const requestedRegion = searchParams.get("region");
  // This is a UI mode only. Master validation and the API remain authoritative.
  const fromDetail = searchParams.get("from") === "detail";
  const specifiedResort = master.data?.resorts.find((item) => item.name === requestedResort);
  const regionCode = requestedRegion ?? specifiedResort?.region_code ?? master.data?.regions[0]?.code;
  const region = master.data?.regions.find((item) => item.code === regionCode);
  const resorts = master.data?.resorts.filter((item) => item.region_code === region?.code && item.is_active) ?? [];
  const selectedResort = requestedResort === null
    ? (fromDetail ? undefined : resorts[0])
    : resorts.find((item) => item.name === requestedResort);
  const resort = selectedResort?.name ?? "";
  const selectionError = master.data && (!region || ((requestedResort !== null || fromDetail) && !selectedResort))
    ? "指定されたエリア・スキー場は投稿対象として選択できません。選び直してください。" : "";
  const [area, setArea] = useState("山頂・上部");
  const [snowType, setSnowType] = useState("パウダー");
  const [snowfall, setSnowfall] = useState("ほぼ無し");
  const [roughness, setRoughness] = useState("きれい");
  const [crowd, setCrowd] = useState("空いている");
  const [comment, setComment] = useState("");

  const [remaining, setRemaining] = useState(0);
  const [checkedUser, setCheckedUser] = useState<string | null>(null);
  const limitReady = checkedUser === user?.id && canSubmitPost(user);
  const [limitError, setLimitError] = useState("");
  const [limitRefresh, setLimitRefresh] = useState(0);
  const [deadline, setDeadline] = useState(0);
  useEffect(() => {
    let active = true;
    if (loading) return;
    if (guest) {
      if (!captchaSiteKey) return;
      fetch("/api/guest/posts", { cache: "no-store", headers: { "x-guest-status": window.location.origin } })
        .then(async (response) => {
          const data = response.ok ? await response.json() : null;
          const status = postingStatus(data);
          if (!active) return;
          if (!status) throw new Error("Guest status unavailable");
          setLimitError("");
          setGuestEnabled(data.enabled === true);
          setRemaining(status.retryAfterSeconds);
          setDeadline(localPostingDeadline(status.retryAfterSeconds));
        }).catch(() => {
          if (!active) return;
          setGuestEnabled(false);
          setLimitError("投稿可能時刻を確認できませんでした。再確認してください。");
        });
      return () => { active = false; };
    }
    if (!canSubmitPost(user)) return;
    fetch("/api/posts", { cache: "no-store" }).then(async (response) => {
      const status = response.ok ? postingStatus(await response.json()) : null;
      if (!status) throw new Error("Status unavailable");
      if (active) { setDeadline(localPostingDeadline(status.retryAfterSeconds)); setRemaining(status.retryAfterSeconds); setCheckedUser(user?.id ?? null); setLimitError(""); }
    }).catch(() => { if (active) { setCheckedUser(null); setLimitError("投稿可能時刻を確認できませんでした。再確認してください。"); } });
    return () => { active = false; };
  }, [user, limitRefresh, guest, loading]);
  useEffect(() => {
    const timer = setInterval(() => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [deadline]);

  useEffect(() => {
    if (!guest || loading || !captchaSiteKey) return;
    // The native wrapper also emits visibilitychange on resume.
    const refresh = () => {
      if (!document.hidden) setLimitRefresh(n => n + 1);
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) refresh(); };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", restore);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", restore);
    };
  }, [guest, loading]);

  async function handleSubmit() {
    if (!(limitReady || canStartGuest) || remaining > 0 || submitting || selectionPending || master.loading || master.error || !selectedResort || selectionError) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const response = await fetch(guest ? "/api/guest/posts" : "/api/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(guest ? { captchaToken } : {}),
          resort,
          area,
          snow_type: snowType,
          snowfall,
          roughness,
          crowd,
          comment,
        }),
      });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        if (response.status === 429) {
          const status = postingStatus(payload);
          if (status) { setDeadline(localPostingDeadline(status.retryAfterSeconds)); setRemaining(status.retryAfterSeconds); }
        }
        if (guest && response.status === 503) setGuestEnabled(false);
        setSubmitError(guest && response.status === 429 && !postingStatus(payload)
          ? "匿名投稿の利用上限に達しました。時間を置いてお試しください。"
          : guest && response.status === 403
            ? "匿名投稿を開始できませんでした。もう一度お試しください。"
            : postErrorMessage(response.status, payload));
        return;
      }
      if (guest) {
        setPostedAsGuest(resort);
        setLimitRefresh(n => n + 1);
      }
      else router.push("/resort/" + encodeURIComponent(resort));
    } catch {
      setSubmitError("通信に失敗しました。もう一度お試しください。");
    } finally {
      if (guest) { setCaptchaToken(""); setCaptchaAttempt((value) => value + 1); }
      setSubmitting(false);
    }
  }
  const loginNext = postUrl(requestedResort ?? undefined, requestedRegion ?? undefined, fromDetail ? "detail" : undefined);
  if (loading)
    return (
      <p role="status" className="p-6">
        {t("ログイン状態を確認しています…")}
      </p>
    );
  if (!guest && !canSubmitPost(user))
    return (
      <PageShell className="px-5 py-8">
        <div className="mx-auto max-w-md">
          <h1 className="text-2xl font-bold">{t("投稿にはログインが必要です")}</h1>
          <p className="my-5">
            {t("メール認証を完了したアカウントをご利用ください。")}
          </p>
          <Link
            className="ui-primary w-full"
            href={"/login?next=" + encodeURIComponent(loginNext)}
          >
            {t("ログイン")}
          </Link>
          <Link
            className="mt-4 block p-3 text-brand"
            href={"/signup?next=" + encodeURIComponent(loginNext)}
          >
            {t("新規登録")}
          </Link>
          <Link className="mt-4 block p-3 text-brand" href="/">
            {t("スキー場一覧へ戻る")}
          </Link>
        </div>
      </PageShell>
    );

  const limitNotice = <>
    <p role="status" className="my-3 text-sm">
      {remaining > 0
        ? t("次の投稿まであと{remaining}", { remaining: remainingPostTime(remaining, locale) })
        : limitReady || guest
          ? t("投稿は全スキー場合わせて1時間に1回までです。")
          : t("投稿可能時刻を確認しています…")}
    </p>
    {limitError && <p role="alert" className="ui-error">{t(limitError)}
      <button type="button" className="ui-secondary ml-2" onClick={() => {
        setCheckedUser(null);
        setLimitRefresh(n => n + 1);
      }}>{t("再確認")}</button>
    </p>}
  </>;

  if (postedAsGuest) return <PageShell className="px-5 py-8">
    <section className="ui-card mx-auto max-w-md space-y-4 p-5">
      <h1 className="text-2xl font-bold">{t("匿名で投稿しました。")}</h1>
      {limitNotice}
      <p>{t("無料会員になると、滑走カレンダーやお気に入りを使えます。")}</p>
      <div className="flex flex-wrap gap-2">
        <Link className="ui-primary" href="/signup?next=%2Fme">{t("無料でアカウント登録")}</Link>
        <Link className="ui-secondary" href={"/resort/" + encodeURIComponent(postedAsGuest)}>{t("投稿先のスキー場を見る")}</Link>
      </div>
    </section>
  </PageShell>;

  return (
    <PageShell>
      <div className="mx-auto max-w-md px-5 py-8">
        <button
          onClick={() => router.push(regionUrl(region?.code))}
          className="mb-6 min-h-11 text-sm text-brand"
        >
          {t("← 戻る")}
        </button>

        <header className="mb-8">

          <h1 className="text-3xl font-bold break-words">
            {fromDetail && selectedResort ? t("{resort}のコンディションを投稿", { resort: resortName(selectedResort) }) : t("コンディションを投稿")}
          </h1>

          <p className="mt-2 text-sm text-slate-600">
            {t("今いるスキー場の状況を教えてください")}
          </p>
          {guest && limitNotice}
        </header>

        <div className="ui-card space-y-6 p-4 sm:p-5">
          {master.loading && <p role="status">{t("エリア・スキー場を読み込んでいます…")}</p>}
          {master.error && <div role="alert" className="ui-error">
            <p>{t(master.error)}</p>
            <button onClick={master.retry} className="min-h-11 py-3 text-brand">{t("再読み込み")}</button>
          </div>}
          {selectionError && <div role="alert" className="ui-error">
            <p>{t(selectionError)}</p>
            {fromDetail && <Link href="/post" className="block min-h-11 py-3 text-brand">{t("投稿先を選び直す")}</Link>}
          </div>}
          {!fromDetail && (
            <>
              <div>
                <label htmlFor="region" className="mb-2 block text-sm font-semibold">{t("エリア")}</label>
                <select id="region" value={region?.code ?? ""} disabled={master.loading || !!master.error || submitting || selectionPending}
                  onChange={(e) => startSelectionTransition(() => router.replace(postUrl(undefined, e.target.value), { scroll: false }))}
                  className="ui-input">
                  <option value="" disabled>{t("エリアを選択してください")}</option>
                  {master.data?.regions.map((item) => <option key={item.code} value={item.code}>{regionName(item)}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="resort" className="mb-2 block text-sm font-semibold">{t("スキー場")}</label>

                <select
                  id="resort" value={resort}
                  disabled={master.loading || !!master.error || !region || submitting || selectionPending || !resorts.length}
                  onChange={(e) => startSelectionTransition(() => router.replace(postUrl(e.target.value, region?.code), { scroll: false }))}
                  className="ui-input"
                >
                  <option value="" disabled>{t("スキー場を選択してください")}</option>
                  {resorts.map((item) => <option key={item.id} value={item.name}>{resortName(item)}</option>)}
                </select>
                {master.data && region && !resorts.length && <p role="status" className="mt-2">{t("このエリアには現在投稿できるスキー場がありません。")}</p>}
              </div>
            </>
          )}

          <div>
            <label htmlFor="slope-area" className="mb-2 block text-sm font-semibold">{t("ゲレンデ内の位置")}</label>

            <select
              id="slope-area" value={area}
              onChange={(e) => setArea(e.target.value)}
              className="ui-input"
            >
              <option value="山頂・上部">{t("山頂・上部")}</option>
              <option value="中腹">{t("中腹")}</option>
              <option value="山麓・下部">{t("山麓・下部")}</option>
              <option value="全体">{t("全体")}</option>
            </select>
          </div>

          <div>
            <label htmlFor="snow-type" className="mb-2 block text-sm font-semibold">{t("雪質")}</label>

            <select
              id="snow-type"
              value={snowType}
              onChange={(e) => setSnowType(e.target.value)}
              className="ui-input"
            >
              {choices.snow_type.map((value) => <option key={value} value={value}>{t(value)}</option>)}
            </select>
          </div>

          <div>
            <label htmlFor="snowfall" className="mb-2 block text-sm font-semibold">
              {t("営業開始後の降雪")}
            </label>

            <select
              id="snowfall" value={snowfall}
              onChange={(e) => setSnowfall(e.target.value)}
              className="ui-input"
            >
              <option value="ほぼ無し">{t("ほぼ無し")}</option>
              <option value="うっすら積もった">{t("うっすら積もった")}</option>
              <option value="そこそこ積もった">{t("そこそこ積もった")}</option>
              <option value="かなり積もった">{t("かなり積もった")}</option>
              <option value="分からない">{t("分からない")}</option>
            </select>
          </div>

          <div>
            <label htmlFor="roughness" className="mb-2 block text-sm font-semibold">
              {t("ゲレンデの荒れ具合")}
            </label>

            <select
              id="roughness"
              value={roughness}
              onChange={(e) => setRoughness(e.target.value)}
              className="ui-input"
            >
              <option value="きれい">{t("きれい")}</option>
              <option value="少し荒れている">{t("少し荒れている")}</option>
              <option value="かなり荒れている">{t("かなり荒れている")}</option>
              <option value="ボコボコ">{t("ボコボコ")}</option>
            </select>
          </div>

          <div>
            <label htmlFor="crowd" className="mb-2 block text-sm font-semibold">{t("混雑")}</label>

            <select
              id="crowd"
              value={crowd}
              onChange={(e) => setCrowd(e.target.value)}
              className="ui-input"
            >
              <option value="空いている">{t("空いている")}</option>
              <option value="普通">{t("普通")}</option>
              <option value="混んでいる">{t("混んでいる")}</option>
            </select>
          </div>

          <div>
            <label htmlFor="comment" className="mb-2 block text-sm font-semibold">
              {t("現地コメント")}
            </label>

            <textarea
              id="comment"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={4}
              maxLength={1000}
              placeholder={t("例：上部はまだパウダー残ってます！")}
              className="ui-input resize-none"
            />
          </div>

          {!guest && limitNotice}
          {submitError && (
            <p role="alert" className="ui-error">
              {t(submitError)}
            </p>
          )}
          {guest && !guestUnavailable && <p className="text-sm">{t("「匿名ユーザー」として投稿されます。")}</p>}
          {guest && !guestUnavailable && remaining === 0 && <AuthCaptcha key={captchaAttempt} onToken={setCaptchaToken} />}
          {guestUnavailable ? (
            <div className="mt-4 space-y-3">
              <p role="status" className="text-sm">{t("現在、匿名投稿を利用できません。")}</p>
              <div className="flex flex-wrap gap-2">
                <Link className="ui-primary" href={"/login?next=" + encodeURIComponent(loginNext)}>{t("ログイン")}</Link>
                <Link className="ui-secondary" href={"/signup?next=" + encodeURIComponent(loginNext)}>{t("新規登録")}</Link>
              </div>
            </div>
          ) : <button
            disabled={!(limitReady || canStartGuest) || remaining > 0 || submitting || selectionPending || master.loading || !!master.error || !selectedResort || !!selectionError}
            onClick={handleSubmit}
            className="ui-primary w-full"
          >
            {submitting ? t("投稿中…") : t("投稿する")}
          </button>}
        </div>

        <p className="mt-6 text-center text-xs text-slate-600">{t("ユーザーの現地投稿として共有されます。")}</p>
      </div>
    </PageShell>
  );
}
export default function PostPage() {
  const { t } = useLanguage();
  return (
    <Suspense fallback={<div>{t("読み込み中...")}</div>}>
      <PostForm />
    </Suspense>
  );
}
