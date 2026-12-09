"use client";
import { LanguageSelect, useLanguage } from "@/components/language-provider";
import { Brand } from "./ui";
import { createContext, useContext, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
const AuthContext = createContext<{ user: User | null; loading: boolean; logout: () => Promise<boolean> }>({
  user: null,
  loading: true,
  logout: async () => false,
});
export const useAuth = () => useContext(AuthContext);
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(!!supabase);
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) {
        setUser(session?.user ?? null);
        setLoading(false);
      }
    });
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (active) {
          setUser(data.user);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
          setLoading(false);
        }
      });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);
  async function logout() {
    if (!supabase) return false;
    const { error } = await supabase.auth.signOut();
    if (error) return false;
    setUser(null);
    router.replace("/");
    router.refresh();
    return true;
  }
  return (
    <AuthContext.Provider value={{ user, loading, logout }}>
      <nav
        aria-label={t("アカウント")}
        className="border-b border-brand/15 bg-white px-4 py-2 text-sm text-ink"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <Link href="/" aria-label={t("SNOW VIKING トップページ")}><Brand /></Link>
          </div>
          <LanguageSelect />
          {loading ? (
            <span role="status">{t("確認中…")}</span>
          ) : user && !user.is_anonymous ? (
            <Link href="/me" className="hidden min-h-11 items-center underline sm:inline-flex">{t("マイページ")}</Link>
          ) : (
            <div className="flex gap-4">
              <Link className="py-3" href="/login">
                {t("ログイン")}
              </Link>
              <Link className="ui-secondary text-xs" href="/signup">
                {t("新規登録")}
              </Link>
            </div>
          )}
        </div>
      </nav>
      {!supabase && (
        <p
          role="status"
          className="bg-accent-soft px-5 py-3 text-center text-sm text-orange-900"
        >
          {t("接続設定が未完了のため、投稿データの取得と認証機能は利用できません。")}
        </p>
      )}
      {children}
    </AuthContext.Provider>
  );
}
