import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMountRaceyConditions } from "../lib/mount-racey-source-preview.ts";

const morning = new Date("2026-12-06T07:35:00+09:00");
const desktop = (time: string, depth = "40 cm", temperature = "-4&#8451;") =>
  `<table class="ski_area_basictable none_sp"><caption>${time} 現在</caption>
    <tr><th>天気</th><th>気温</th><th>積雪量</th></tr>
    <tr><td>雪</td><td>${temperature}</td><td>${depth}</td></tr>
  </table>`;
const mobile = (time: string, depth = "40 cm") =>
  `<table class="lift-cond"><caption>${time} 現在</caption>
    <tr><th>気温</th><td>−4℃</td></tr><tr><th>積雪量</th><td>${depth}</td></tr>
  </table>`;
const english = (time: string, depth: number) =>
  `<h3>Snowfall (cm)</h3><p>${time}</p><p><span>${depth}</span> cm</p>`;

test("uses Japanese snow depth over English and does not infer new snow or quality", () => {
  const time = "2026-12-05 23:14";
  assert.deepEqual(inspectMountRaceyConditions(desktop(time) + mobile(time), morning, english(time, 41)), {
    informationAt: "2026-12-05T23:14:00+09:00",
    temperatureC: -4,
    snowDepthCm: 40,
    isCurrentJstDate: false,
    newSnowCm: null,
    snowfallPeriod: null,
    snowQuality: null,
  });
});

test("maps the matching English Snowfall value only to missing Japanese snow depth", () => {
  const time = "2026-12-06 07:20";
  const report = inspectMountRaceyConditions(desktop(time, "--"), morning, english(time, 0));
  assert.equal(report?.snowDepthCm, 0);
  assert.equal(report?.newSnowCm, null);
  assert.equal(report?.isCurrentJstDate, true);
  assert.equal(inspectMountRaceyConditions(desktop(time, "0 cm"), morning, english(time, 9))?.snowDepthCm, 0);
  assert.equal(inspectMountRaceyConditions(desktop(time, "--"), morning, english("2026-12-05 23:14", 40))?.snowDepthCm, null);
  assert.equal(inspectMountRaceyConditions("", morning, english(time, 40)), null);
});

test("rejects conflicting layouts, invalid measurements, and invalid or future times", () => {
  const time = "2026-12-06 07:20";
  assert.equal(inspectMountRaceyConditions(desktop(time) + mobile(time, "41 cm"), morning), null);
  assert.equal(inspectMountRaceyConditions(desktop(time, "-1 cm", "99℃"), morning), null);
  assert.equal(inspectMountRaceyConditions(desktop("2026-12-06 08:00"), morning), null);
  assert.equal(inspectMountRaceyConditions(desktop("2026-11-31 07:20"), morning), null);
});
