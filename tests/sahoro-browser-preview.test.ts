import { test } from "node:test";
import assert from "node:assert/strict";
import { compareSahoroSamples, readSahoroVisibleValues, sahoroOfficialUrl, type SahoroSample } from "../lib/sahoro-browser-preview.ts";

const sample = (checkedAt: string, temperatureC: number|null = -6, baseSnowDepthCm: number|null = 50,
  summitSnowDepthCm: number|null = 60): SahoroSample => ({ checkedAt, sourceUrl: sahoroOfficialUrl, temperatureC, baseSnowDepthCm, summitSnowDepthCm });

test("visible temperature and mountain snow depth are read without attributing a location to temperature", () => {
  const labels = ["【山麓】", "【山頂】"];
  assert.deepEqual(readSahoroVisibleValues(["気温−6℃"], [{labels, cells:[["50cm"],["60cm"]]}]),
    {temperatureC:-6,baseSnowDepthCm:50,summitSnowDepthCm:60});
  assert.deepEqual(readSahoroVisibleValues(["-6℃", "気温99℃"], [{labels:[...labels].reverse(),cells:[["50cm"],["60cm"]]}]),
    {temperatureC:null,baseSnowDepthCm:null,summitSnowDepthCm:null});
  assert.deepEqual(readSahoroVisibleValues([], [{labels,cells:[["0cm"],["—"]]}, {labels,cells:[["10cm"],["—"]]}]),
    {temperatureC:null,baseSnowDepthCm:null,summitSnowDepthCm:null});
});

test("a change across midnight alone is insufficient and a same-day change is independent per item", () => {
  const lastNight = sample("2026-12-12T22:00:00+09:00");
  const morning = sample("2026-12-13T07:00:00+09:00", -5, 50, 60);
  const first = compareSahoroSamples(morning, [lastNight]);
  assert.equal(first.fields.temperatureC.value,null);
  assert.equal(first.fields.temperatureC.previousDayValue,-6);
  const later = sample("2026-12-13T07:30:00+09:00", -4, 50, 0);
  const result = compareSahoroSamples(later,[lastNight,morning]);
  assert.equal(result.fields.temperatureC.value,-4);
  assert.equal(result.fields.baseSnowDepthCm.value,null);
  assert.equal(result.fields.summitSnowDepthCm.value,0);
  assert.equal(result.fields.summitSnowDepthCm.changedSinceCheck,morning.checkedAt);
  assert.equal(result.officialWebsiteCheckedAt,later.checkedAt);
  assert.equal(result.publishedAt,null);
  assert.equal(result.observedAt,null);
  const revert = sample("2026-12-13T08:00:00+09:00");
  assert.equal(compareSahoroSamples(revert,[lastNight,morning,later]).fields.temperatureC.value,null);
});
