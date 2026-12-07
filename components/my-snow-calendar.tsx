"use client";

import { useState } from "react";
import { useLanguage } from "./language-provider";

export function MySnowCalendar({ today, start, days, selectedDay, onSelect }: {
  today: string; start: string; days: string[]; selectedDay: string | null; onSelect: (day: string | null) => void;
}) {
  const { locale, t } = useLanguage();
  const [visibleMonth, setVisibleMonth] = useState(today.slice(0, 7));
  const [year, month] = visibleMonth.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const monthName = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(first);
  const dayCount = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const dayLabel = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" });

  function move(step: number) {
    setVisibleMonth(new Date(Date.UTC(year, month - 1 + step, 1)).toISOString().slice(0, 7));
  }

  return <section className="ui-card space-y-3 p-4">
    <h2 className="font-bold">{t("滑走カレンダー")}</h2>
    <div className="flex items-center justify-between gap-2">
      <button type="button" className="ui-secondary" aria-label={t("前の月")} disabled={visibleMonth <= start.slice(0, 7)} onClick={() => move(-1)}>‹</button>
      <p aria-live="polite">{monthName}</p>
      <button type="button" className="ui-secondary" aria-label={t("次の月")} disabled={visibleMonth >= today.slice(0, 7)} onClick={() => move(1)}>›</button>
    </div>
    <div className="grid grid-cols-7 gap-1 text-center text-xs">
      {Array.from({ length: 7 }, (_, index) =>
        <span key={index}>{weekday.format(new Date(Date.UTC(2026, 0, 4 + index)))}</span>)}
      {Array.from({ length: first.getUTCDay() }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
      {Array.from({ length: dayCount }, (_, index) => {
        const number = index + 1;
        const day = `${visibleMonth}-${String(number).padStart(2, "0")}`;
        return days.includes(day)
          ? <button key={day} type="button" className="min-h-11 rounded-md bg-brand-soft font-bold text-brand aria-pressed:bg-brand aria-pressed:text-white"
              aria-label={dayLabel.format(new Date(day))} aria-pressed={selectedDay === day}
              onClick={() => onSelect(selectedDay === day ? null : day)}>{number}</button>
          : <span key={day} className="grid min-h-11 place-items-center text-slate-600">{number}</span>;
      })}
    </div>
    {selectedDay && <button type="button" className="ui-secondary" onClick={() => onSelect(null)}>{t("日付の絞り込みを解除")}</button>}
  </section>;
}
