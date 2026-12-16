import type { Metadata } from "next";
import { DemoFrame } from "@/components/demo/frame";
import { requestLocale } from "@/lib/i18n/request-locale";
import { translate } from "@/lib/i18n/messages";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
    title: translate(locale, "SNOW VIKING｜スキー場関係者向けデモ"),
    description: translate(locale, "固定日の架空サンプルとブラウザ内の投稿体験で操作できる、サービス紹介デモです。"),
    robots: { index: false, follow: false },
  };
}

export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return <DemoFrame>{children}</DemoFrame>;
}
