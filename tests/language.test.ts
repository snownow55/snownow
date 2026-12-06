import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { headerLanguages, initialLocale } from "../lib/i18n/locale.ts";
import { translate } from "../lib/i18n/messages.ts";
import { englishResortName, regionLabel } from "../lib/i18n/place-names.ts";
import { choices } from "../lib/app-post-validation.ts";

test("initial language uses an explicit selection, then supported languages in priority order", () => {
  assert.equal(initialLocale("ja", headerLanguages("en-US,en;q=0.9")), "ja");
  assert.equal(initialLocale(undefined, headerLanguages("ko-KR,ja;q=0.2,en-GB;q=0.8")), "en");
  assert.equal(initialLocale(undefined, headerLanguages("en;q=0,ko;q=1")), "ja");
});

test("the English catalog covers the master and canonical post selections", () => {
  const master = JSON.parse(readFileSync(new URL("../data/resort-master.json", import.meta.url), "utf8"));
  for (const { name } of master.resorts) assert.ok(englishResortName(name), name);
  for (const region of master.regions) assert.notEqual(regionLabel("en", region), region.name);
  for (const values of Object.values(choices)) {
    for (const value of values) {
      assert.notEqual(translate("en", value), value);
      assert.equal(translate("ja", value), value);
    }
  }
  assert.equal(translate("en", "施設が発表した原文"), "施設が発表した原文");
  assert.equal(translate("en", "{resort}のコンディションを投稿", { resort: "Kiroro" }), "Post conditions at Kiroro");
});
