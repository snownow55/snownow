import assert from "node:assert/strict";
import { test } from "node:test";
import { collectOfficialConditions, type CollectionStore } from "../lib/official-collector.ts";
import { facilityAdapter } from "../lib/official-facility-adapters.ts";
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

test("the shared collector stores only permitted Mount Racey fields and masks previous-day data", async () => {
  const adapter = facilityAdapter("mount-racey-html");
  assert.ok(adapter);
  const source = {
    id: 5, resort_id: 11, resort_name: adapter.resortName, source_url: adapter.url,
    adapter_key: "mount-racey-html", enabled: true, access_permission: "allowed", publication_permission: "allowed",
  } as const;
  const observations: Parameters<CollectionStore["store"]>[1][] = [];
  const store: CollectionStore = {
    async loadSource() { return source; },
    async store(_, row) { observations.push(row); return "saved"; },
  };
  async function collect(body: string) {
    const results = await collectOfficialConditions([{ id: source.id, url: source.source_url }], store, {
      now: () => morning,
      request: async url => {
        assert.equal(url, source.source_url);
        return new Response(body, { headers: { "content-type": "text/html" } });
      },
    });
    assert.deepEqual(results, [{ id: source.id, result: "saved" }]);
  }

  await collect(desktop("2026-12-06 07:20"));
  await collect(desktop("2026-12-05 23:14"));
  const [current, prior] = observations;
  assert.equal(current.status, "success");
  assert.equal(current.snow_depth_cm, 40);
  assert.equal(current.temperature_c, -4);
  assert.equal(current.observed_at, "2026-12-05T22:20:00.000Z");
  assert.equal(current.published_at, null);
  assert.equal(current.new_snow_cm, null);
  assert.equal(current.official_snow_quality, null);
  assert.equal(prior.status, "stale");
  assert.equal(prior.snow_depth_cm, null);
  assert.equal(prior.temperature_c, null);
});

test("the shared collector skips a disabled Mount Racey source before network or storage", async () => {
  const adapter = facilityAdapter("mount-racey-html");
  assert.ok(adapter);
  const source = {
    id: 5, resort_id: 11, resort_name: adapter.resortName, source_url: adapter.url,
    adapter_key: "mount-racey-html", enabled: false, access_permission: "allowed", publication_permission: "allowed",
  } as const;
  const results = await collectOfficialConditions([{ id: source.id, url: adapter.url }], {
    async loadSource() { return source; },
    async store() { assert.fail("storage must not be called"); },
  }, { request: async () => assert.fail("HTTP must not be called") });
  assert.deepEqual(results, [{ id: source.id, result: "skipped" }]);
});
