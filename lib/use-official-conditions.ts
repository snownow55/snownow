"use client";
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { loadOfficialConditions, type OfficialCondition } from "./official-conditions";
import { loadXSnowfall } from "./official-x-snowfall";

export function useOfficialConditions(enabled: boolean) {
  const [rows, setRows] = useState<OfficialCondition[]>([]);
  const [now, setNow] = useState<Date | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let request = 0;
    function refresh() {
      const revision = ++request;
      setNow(new Date());
      loadOfficialConditions(supabase).then(async base => {
        if (process.env.NEXT_PUBLIC_OFFICIAL_X_ENABLED !== "true") return base;
        const supplements = await loadXSnowfall(supabase).catch(() => []);
        const byResort = new Map(supplements.map(row => [row.resort_id, row]));
        return base.map(row => {
          const supplement = byResort.get(row.resort_id);
          return row.new_snow_cm === null && supplement ? { ...row, x_snowfall: supplement } : row;
        });
      }).then(
        (data) => { if (active && revision === request) { setRows(data); setError(""); } },
        () => { if (active && revision === request) { setRows([]); setError("公式情報を取得できませんでした。"); } },
      );
    }
    refresh();
    // Re-evaluate JST validity even if the page stays open overnight.
    const timer = setInterval(() => setNow(new Date()), 1000);
    const refreshTimer = setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { active = false; clearInterval(timer); clearInterval(refreshTimer); window.removeEventListener("focus", refresh); };
  }, [enabled]);
  return { rows, now, error };
}
