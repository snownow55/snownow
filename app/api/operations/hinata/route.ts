import { japanDate } from "@/lib/official-conditions";

// Read only the already-public projection. This route never contacts X.
export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return new Response(null, { status: 503 });
  const endpoint = new URL("/rest/v1/official_morning_conditions", url);
  endpoint.search = "resort_id=eq.36&select=status,observation_date,source_url";
  const res = await fetch(endpoint, {
    headers: { apikey: key }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6000),
  });
  const rows = res.ok ? await res.json() : null;
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0].source_url !== "https://x.com/hinata_ski") {
    return new Response(null, { status: 503 });
  }
  const day = japanDate(new Date());
  return Response.json({day, published: rows[0].status === "success" && rows[0].observation_date === day},
    {headers: {"Cache-Control": "no-store"}});
}
