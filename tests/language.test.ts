import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { languages, headerLanguages, initialLocale } from "../lib/i18n/locale.ts";
import { translate } from "../lib/i18n/messages.ts";
import { resortLabel, resortSearchNames, englishResortName, regionLabel } from "../lib/i18n/place-names.ts";
import { chineseMessages } from "../lib/i18n/chinese.ts";
import { officialQualityLabel } from "../lib/i18n/official-quality.ts";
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

test("Chinese device locales prefer script, then region; manual preferences win", () => {
  for (const lang of ["zh", "zh-CN", "zh-SG", "zh-Hans-HK", "zh_Hans"]) {
    assert.equal(initialLocale(null, [lang]), "zh-Hans", lang);
  }
  for (const lang of ["zh-TW", "zh-HK", "zh-MO", "zh-Hant-CN"]) {
    assert.equal(initialLocale(null, ["*", lang, "ja"]), "zh-Hant", lang);
  }
  assert.equal(initialLocale("zh-Hant", ["en-US"]), "zh-Hant");
  assert.equal(initialLocale("invalid", headerLanguages("ja;q=0.5,zh-HK;q=0.8")), "zh-Hant");
});

test("all labels retain their placeholders and canonical master entries are searchable", () => {
  const master = JSON.parse(readFileSync(new URL("../data/resort-master.json", import.meta.url), "utf8"));
  for (const key of Object.keys(chineseMessages)) {
    for (const locale of languages) {
      const label = translate(locale, key);
      assert.ok(label.trim(), key);
      assert.deepEqual(label.match(/\{\w+\}/g)?.sort() ?? [], key.match(/\{\w+\}/g)?.sort() ?? [], key);
    }
  }
  for (const locale of ["zh-Hans", "zh-Hant"] as const) {
    for (const resort of master.resorts) {
      const label = resortLabel(locale, resort);
      assert.ok(resortSearchNames(resort.name).includes(label), resort.name);
      assert.doesNotMatch(label, /[ぁ-んァ-ヶ]/);
    }
    for (const region of master.regions) assert.doesNotMatch(regionLabel(locale, region), /[ぁ-んァ-ヶ・]/);
    for (const value of Object.values(choices).flat()) assert.ok(Object.hasOwn(chineseMessages, value), value);
  }
  assert.ok(resortSearchNames("ニセコHANAZONOリゾート").includes("二世古"));
  assert.equal(resortLabel("zh-Hans", { name: "new", display_name: "Original" }), "Original");
});

test("official snow quality has an independent allowlist, never translates unknown text", () => {
  assert.equal(officialQualityLabel("zh-Hans", "乾雪"), "干雪");
  assert.equal(officialQualityLabel("zh-Hant", "圧雪／粉雪"), "壓雪／粉雪");
  for (const value of ["パウダー／非圧雪エリア", "普通", "ログイン"]) {
    for (const locale of languages) assert.equal(officialQualityLabel(locale, value), value);
  }
});
