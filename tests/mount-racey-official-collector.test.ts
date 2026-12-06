import assert from "node:assert/strict";
import { test } from "node:test";
import { collectOfficialConditions, type CollectionStore } from "../lib/official-collector.ts";
import { facilityAdapter } from "../lib/official-facility-adapters.ts";

const morning = new Date("2026-12-06T07:35:00+09:00");
const desktop = (time: string, depth = "40 cm", temperature = "-4&#8451;") =>
  `<table class="ski_area_basictable none_sp"><caption>${time} 現在</caption>
    <tr><th>天気</th><th>気温</th><th>積雪量</th></tr>
    <tr><td>雪</td><td>${temperature}</td><td>${depth}</td></tr>
  </table>`;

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
