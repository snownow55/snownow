import type { NextConfig } from "next";

// A hosted Preview must only permit account and reaction writes against snownow-dev.
if (process.env.VERCEL_ENV === "preview" || (process.env.VERCEL === "1" && !process.env.VERCEL_ENV)) {
  const developmentSupabase = "https://viidjrhaoxcvunbfdbni.supabase.co";
  if (process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") !== developmentSupabase) {
    throw new Error("Preview requires the snownow-dev Supabase project.");
  }
}

const nextConfig: NextConfig = {
  // Keep isolated browser tests separate from an existing development server.
  distDir: process.env.SNOW_E2E === "1" ? ".next-e2e" : ".next",
};

export default nextConfig;
