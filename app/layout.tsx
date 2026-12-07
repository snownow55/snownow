import { LanguageProvider } from "@/components/language-provider";
import { requestLocale } from "@/lib/i18n/request-locale";
import { WebAnalytics } from "@/components/web-analytics";
import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";

const baseMetadata: Metadata = {
  title: "SNOW VIKING",
  description: "ゲレンデ選びに今の情報を。朝の公式情報とユーザーの現地コンディションを共有するSNOW VIKING。",
  applicationName: "SNOW VIKING",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icons/snow-viking-192-v2.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/snow-viking-180-v2.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: { capable: true, title: "SNOW VIKING", statusBarStyle: "default" },
};

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return locale === "en" ? {
    ...baseMetadata,
    description: "Check official morning conditions and share live ski resort reports with SNOW VIKING.",
  } : baseMetadata;
}

export const viewport: Viewport = { themeColor: "#087d89", viewportFit: "cover" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await requestLocale();
  return (
    <html
      lang={locale}
      className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <LanguageProvider initial={locale}>{children}</LanguageProvider>
        <WebAnalytics />
      </body>
    </html>
  );
}
