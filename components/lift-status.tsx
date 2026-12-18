"use client";
import { useEffect, useState } from "react";
import { useLanguage } from "./language-provider";
import {
  currentOperations,
  kurodakeSource,
  type Operations,
} from "@/lib/lift-operations";

const copy = {
  ja: {
    ropeway: "ロープウェイ",
    lift: "リフト",
    open: "運行",
    suspended: "運休",
    partial: "一部運休",
    standby: "待機中",
    closed: "営業終了",
    wind: "強風",
    weather: "悪天候",
    maintenance: "整備・点検",
    snow: "積雪不足",
    other: "理由は公式情報をご確認ください",
    speed: "風速",
    updated: "運行情報の公式更新",
  },
  en: {
    ropeway: "Ropeway",
    lift: "Lift",
    open: "Operating",
    suspended: "Suspended",
    partial: "Partially suspended",
    standby: "On standby",
    closed: "Closed",
    wind: "Strong winds",
    weather: "Bad weather",
    maintenance: "Maintenance",
    snow: "Insufficient snow",
    other: "See the official notice for details",
    speed: "Wind speed",
    updated: "Operations updated",
  },
  "zh-Hans": {
    ropeway: "空中缆车",
    lift: "吊椅缆车",
    open: "运行中",
    suspended: "停运",
    partial: "部分停运",
    standby: "待命中",
    closed: "已结束营业",
    wind: "强风",
    weather: "天气恶劣",
    maintenance: "维护检查",
    snow: "积雪不足",
    other: "原因请查看官方公告",
    speed: "风速",
    updated: "运行信息官方更新",
  },
  "zh-Hant": {
    ropeway: "空中纜車",
    lift: "吊椅纜車",
    open: "行駛中",
    suspended: "停駛",
    partial: "部分停駛",
    standby: "待命中",
    closed: "已結束營業",
    wind: "強風",
    weather: "天候不佳",
    maintenance: "維護檢查",
    snow: "積雪不足",
    other: "原因請查看官方公告",
    speed: "風速",
    updated: "營運資訊官方更新",
  },
};

export function LiftStatus() {
  const { locale } = useLanguage();
  const t = copy[locale];
  const [data, setData] = useState<Operations | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function poll() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const res = await fetch("/api/operations/kurodake", {
          signal: controller.signal,
          cache: "no-store",
        });
        const value: Operations | null = res.ok ? await res.json() : null;
        setData(
          value?.source === kurodakeSource &&
            Array.isArray(value.lines) &&
            currentOperations(value, new Date())
            ? value
            : null,
        );
      } catch {
        setData(null);
      } finally {
        busy = false;
      }
    }
    void poll();
    const timer = setInterval(poll, 5 * 60_000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", poll);
    };
  }, []);
  if (!data || !currentOperations(data, new Date())) return null;
  const caution = data.lines.some(
    (l) => l.state === "suspended" || l.state === "partial",
  );
  return (
    <div
      role="status"
      className={
        caution
          ? "mb-2 rounded-lg border border-orange-500 bg-orange-50 p-3 text-sm font-bold text-orange-950"
          : "mb-2 rounded-lg bg-brand-soft p-3 text-sm"
      }
    >
      {data.lines.map((l) => (
        <p key={l.kind}>
          {t[l.kind]} {t[l.state]}
          {l.reason && " (" + t[l.reason] + ")"}
        </p>
      ))}
      {data.windMs !== null && (
        <p>
          {t.speed} {data.windMs} m/s
        </p>
      )}
      <p className="text-xs font-normal">
        {t.updated}{" "}
        <time dateTime={data.updatedAt}>
          {new Date(data.updatedAt).toLocaleString(locale, {
            timeZone: "Asia/Tokyo",
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}{" "}
          JST
        </time>
      </p>
    </div>
  );
}
