"use client";
import { useLanguage } from "@/components/language-provider";
import { PageShell } from "@/components/ui";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { safeNext } from "@/lib/auth-policy";
import { AuthCaptcha, captchaSiteKey } from "@/components/auth-captcha";
import { useAuth } from "./auth-provider";
type Mode = "login" | "signup" | "forgot" | "reset";
const MIN_PASSWORD_LENGTH = 8;
const titles = {
  login: "ログイン",
  signup: "新規登録",
  forgot: "パスワード再設定メール",
  reset: "新しいパスワード",
};
export function AuthForm({ mode }: { mode: Mode }) {
  const { t, locale } = useLanguage();
  const params = useSearchParams();
  const router = useRouter();
  const { user, loading } = useAuth();
  const [agreed,setAgreed]=useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaAttempt, setCaptchaAttempt] = useState(0);
  const needsCaptcha = !!captchaSiteKey && mode !== "reset";
  const next = safeNext(params.get("next"));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy || (needsCaptcha && !captchaToken)) return;
    if(mode==="signup"&&!agreed){setError("利用規約とプライバシーポリシーをご確認ください。");return;}
    setError("");
    setMessage("");
    if (
      (mode === "signup" || mode === "reset") &&
      password.length < MIN_PASSWORD_LENGTH
    ) {
      setError(t("パスワードは{min}文字以上で入力してください。", { min: MIN_PASSWORD_LENGTH }));
      return;
    }
    if ((mode === "signup" || mode === "reset") && password !== confirmation) {
      setError("パスワードが一致していません。");
      return;
    }
    setBusy(true);
    try {
      const callback = new URL("/auth/callback", window.location.origin);
      if (mode === "signup") {
        callback.searchParams.set("type", "signup");
        callback.searchParams.set("next", next);
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: callback.href, captchaToken: captchaToken || undefined },
        });
        if (error) throw error;
        if (data.session) {
          const { error: signOutError } = await supabase.auth.signOut();
          if (signOutError) throw signOutError;
          setError(
            "メール確認が必須になっていません。運営にお問い合わせください。",
          );
        } else
          setMessage(
            "登録可能な場合、確認メールを送信しました。メール内のリンクから登録を完了してください。",
          );
      } else if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
          options: { captchaToken: captchaToken || undefined },
        });
        if (error) throw error;
        router.replace(next);
        router.refresh();
      } else if (mode === "forgot") {
        callback.searchParams.set("type", "recovery");
        const { error } = await supabase.auth.resetPasswordForEmail(
          email.trim(),
          { redirectTo: callback.href, captchaToken: captchaToken || undefined },
        );
        if (error) throw error;
        setMessage(
          "登録済みのメールアドレスであれば、再設定メールを送信しました。",
        );
      } else {
        const { data, error } = await supabase.auth.getUser();
        if (error || !data.user || data.user.is_anonymous)
          throw new Error("No authenticated user");
        const { error: updateError } = await supabase.auth.updateUser({
          password,
        });
        if (updateError) throw updateError;
        const { error: signOutError } = await supabase.auth.signOut();
        if (signOutError) {
          setPassword("");
          setConfirmation("");
          setError("パスワードは変更済みですが、ログアウトに失敗しました。もう一度ログアウトしてください。次回ログインには新しいパスワードをご利用ください。");
          return;
        }
        router.replace("/login?notice=password-updated");
        router.refresh();
      }
      setPassword("");
      setConfirmation("");
    } catch {
      setError(
        mode === "login"
          ? "ログインできませんでした。メールアドレス・パスワード・メール確認の完了をご確認ください。"
          : "処理を完了できませんでした。リンクの期限や入力内容を確認し、もう一度お試しください。",
      );
    } finally {
      setBusy(false);
      if (needsCaptcha) { setCaptchaToken(""); setCaptchaAttempt((value) => value + 1); }
    }
  }
  async function resend() {
    if (!supabase || busy || !email.trim()) {
      setError("メールアドレスを入力してください。");
      return;
    }
    if (needsCaptcha && !captchaToken) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const callback = new URL("/auth/callback", window.location.origin);
      callback.searchParams.set("type", "signup");
      callback.searchParams.set("next", next);
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: email.trim(),
        options: { emailRedirectTo: callback.href, captchaToken: captchaToken || undefined },
      });
      if (error)
        setError(
          "確認メールを再送できませんでした。時間を置いてお試しください。",
        );
      else setMessage("再送可能な場合、確認メールを送信しました。");
    } catch {
      setError("通信に失敗しました。もう一度お試しください。");
    } finally {
      setBusy(false);
      if (needsCaptcha) { setCaptchaToken(""); setCaptchaAttempt((value) => value + 1); }
    }
  }
  const resetUnavailable =
    mode === "reset" && (loading || !user || user.is_anonymous);
  const input =
    "ui-input mt-2";
  return (
    <PageShell className="px-5 py-8">
      <div className="ui-card mx-auto max-w-md p-5 sm:p-7">
        <h1 className="mb-4 text-2xl font-bold">{t(titles[mode])}</h1>
        {!supabase && (
          <p role="alert" className="mb-5 ui-error">
            {t("認証サービスの設定が未完了です。現在は登録・ログインできません。")}
          </p>
        )}
        {params.get("error") === "callback" && (
          <p role="alert" className="mb-5 ui-error">
            {t("認証リンクが無効または期限切れです。確認メールは新規登録画面から再送できます。パスワード再設定は下のリンクからやり直してください。")}
          </p>
        )}
        {mode === "login" && params.get("notice") === "signup-sign-in" && (
          <p role="status" className="mb-5">
            {t("メール確認が済んでいる場合は、登録したメールアドレスとパスワードでログインしてください。確認が済んでいない場合は、新規登録画面から確認メールを再送してください。")}
          </p>
        )}
        {params.get("notice") === "password-updated" && (
          <p role="status" className="mb-5">
            {t("パスワードを変更しました。再度ログインしてください。")}
          </p>
        )}
        {resetUnavailable && (
          <p role="status" className="mb-5">
            {loading
              ? t("認証を確認しています…")
              : t("再設定メールのリンクから開いてください。")}
          </p>
        )}
        {mode === "signup" && user?.is_anonymous && <p className="mb-4 text-sm">{t("この端末での匿名投稿は、新規アカウントの投稿履歴には引き継がれません。")}</p>}
        <form onSubmit={submit} className="space-y-5">
          {mode !== "reset" && (
            <label className="block">
              {t("メールアドレス")}
              <input
                className={input}
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          )}
          {mode !== "forgot" && (
            <label className="block">
              {mode === "reset" ? t("新しいパスワード") : t("パスワード")}
              <input
                className={input}
                type="password"
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                minLength={mode === "login" ? undefined : MIN_PASSWORD_LENGTH}
                maxLength={128}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          )}
          {(mode === "signup" || mode === "reset") && (
            <>
              <p className="text-sm text-slate-600">
                {t("{min}文字以上で入力してください。", { min: MIN_PASSWORD_LENGTH })}
              </p>
              <label className="block">
                {t("パスワード（確認）")}
                <input
                  className={input}
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                />
              </label>
            </>
          )}
          {error && (
            <p role="alert" className="ui-error">
              {t(error)}
            </p>
          )}
          {message && (
            <p role="status" className="text-brand">
              {t(message)}
            </p>
          )}
          {mode==="signup"&&<label className="flex gap-2 text-sm"><input type="checkbox" required checked={agreed} onChange={e=>setAgreed(e.target.checked)}/><span>{locale === "en" && "I agree to the "}<Link href="/terms" className="underline">{t("利用規約")}</Link>{t("に同意し、")}<Link href="/privacy" className="underline">{t("プライバシーポリシー")}</Link>{t("を確認しました。不適切な投稿・嫌がらせは禁止されています。")}</span></label>}
          {needsCaptcha && <AuthCaptcha key={captchaAttempt} onToken={setCaptchaToken} />}
          <button
            disabled={!supabase || busy || resetUnavailable || (needsCaptcha && !captchaToken)}
            className="ui-primary min-h-12 w-full"
          >
            {busy
              ? t("処理中…")
              : mode === "forgot"
                ? t("再設定メールを送信")
                : mode === "reset"
                  ? t("パスワードを変更")
                  : t(titles[mode])}
          </button>
          {mode === "signup" && (
            <button
              type="button"
              disabled={!supabase || busy || (needsCaptcha && !captchaToken)}
              onClick={resend}
              className="ui-secondary min-h-12 w-full"
            >
              {t("確認メールを再送")}
            </button>
          )}
        </form>
        <div className="mt-6 flex flex-col gap-4 text-brand">
          <Link href={`/login?next=${encodeURIComponent(next)}`}>{t("ログイン")}</Link>
          <Link href={`/signup?next=${encodeURIComponent(next)}`}>
            {t("新規登録")}
          </Link>
          <Link href="/forgot-password">{t("パスワードを忘れた方")}</Link>
          <Link href="/">{t("スキー場一覧へ戻る")}</Link>
        </div>
      </div>
    </PageShell>
  );
}
