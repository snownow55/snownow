import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMountRaceySnowfall } from "../lib/mount-racey-source-preview.ts";

const panel = (date: string, clock: string, value: string) =>
  `<h3>Snowfall (cm)</h3><p>${date} ${clock}</p><p><span>${value}</span> cm</p>`;
const widget = panel("2026-12-05", "23:14", "40");
const morning = new Date("2026-12-06T07:35:00+09:00");

test("keeps displayed snowfall and unknown period without promoting a prior-day reading", () => {
  assert.deepEqual(inspectMountRaceySnowfall(widget, morning), {
    snowfallCm: 40,
    snowfallPeriod: null,
    displayedAt: "2026-12-05T23:14:00+09:00",
    isCurrentJstDate: false,
  });
});

test("preserves an explicit zero and rejects missing, conflicting, or invalid panels", () => {
  assert.equal(inspectMountRaceySnowfall(panel("2026-12-06", "07:20", "0"), morning)?.snowfallCm, 0);
  assert.equal(inspectMountRaceySnowfall(widget + widget, morning), null);
  assert.equal(inspectMountRaceySnowfall(panel("2026-12-06", "07:20", "--"), morning), null);
  assert.equal(inspectMountRaceySnowfall(panel("2026-12-06", "08:00", "3"), morning), null);
  assert.equal(inspectMountRaceySnowfall(panel("2026-11-31", "07:20", "3"), morning), null);
  assert.equal(inspectMountRaceySnowfall("<th>積雪量</th><td>40 cm</td>", morning), null);
});
