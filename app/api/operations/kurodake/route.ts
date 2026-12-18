import { unstable_cache } from "next/cache";
import {
  currentOperations,
  kurodakeSource,
  parseKurodakeOperations,
} from "@/lib/lift-operations";
import { japanDate } from "@/lib/official-conditions";

const readPanel = unstable_cache(
  async (_day: string) => {
    const response = await fetch(kurodakeSource, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(7000),
    });
    if (
      !response.ok ||
      !response.headers.get("content-type")?.includes("text/html")
    )
      return null;
    const html = await response.text();
    return html.length <= 512_000
      ? parseKurodakeOperations(html, new Date())
      : null;
  },
  ["kurodake-operations-v1"],
  { revalidate: 600 },
);

export async function GET() {
  // Separate from the existing morning-condition permission and collection.
  if (process.env.VERCEL_ENV !== "production" || process.env.KURODAKE_OPERATIONS_DISABLED === "true")
    return new Response(null, { status: 404 });
  const now = new Date();
  const local = new Date(+now + 9 * 3600000);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (minute < 405 || minute >= 17 * 60) return Response.json(null);
  const report = await readPanel(japanDate(now)).catch(() => null);
  return Response.json(
    report && currentOperations(report, new Date()) ? report : null,
    { headers: { "Cache-Control": "no-store" } },
  );
}
