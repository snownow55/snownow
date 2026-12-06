import type { Locale } from "./locale.ts";

const englishResorts: Readonly<Record<string, string>> = {
  "さっぽろばんけい": "Sapporo Bankei Ski Area",
  "サッポロテイネ": "Sapporo Teine",
  "Fu'sスノーエリア": "Fu's Snow Area",
  "札幌国際スキー場": "Sapporo Kokusai Ski Resort",
  "キロロ": "Kiroro Snow World",
  "オーンズ": "Snow Cruise Onze",
  "朝里川温泉スキー場": "Asarigawa Onsen Ski Resort",
  "小樽天狗山スキー場": "Otaru Tenguyama Ski Resort",
  "コンサドーレ仁木スキーパーク": "Consadole Niki Ski Park",
  "北長沼スキー場": "Kita Naganuma Ski Area",
  "マウントレースイ": "Mount Racey Ski Resort",
  "中山峠スキー場": "Nakayama Pass Ski Area",
  "札幌藻岩山スキー場": "Sapporo Moiwayama Ski Resort",
  "北海道グリーンランド": "Hokkaido Greenland",
  "萩の山スキー場": "Haginoyama Ski Area",
  "桂沢国設スキー場": "Katsurazawa Ski Area",
  "美唄国設スキー場": "Bibai Ski Area",
  "かもい岳スキー場": "Kamoidake Ski Area",
  "ASHIMOI KANKO 高穂スキー場": "ASHIMOI KANKO Takaho Ski Area",
  "サンタプレゼントパーク": "Santa Present Park",
  "カムイスキーリンクス": "Kamui Ski Links",
  "キャンモアスキービレッジ": "Canmore Ski Village",
  "ぴっぷスキー場": "Pippu Ski Area",
  "旭岳ロープウェイ": "Asahidake Ropeway",
  "大雪山黒岳スキー場": "Daisetsuzan Kurodake Ski Area",
  "富良野スキー場": "Furano Ski Resort",
  "国設南ふらのスキー場": "Minamifurano Ski Area",
  "和寒東山スキー場": "Wassamu Higashiyama Ski Area",
  "ほろたちスキー場": "Horotachi Ski Area",
  "士別日向スキー場": "Shibetsu Hinata Ski Area",
  "名寄ピヤシリスキー場": "Nayoro Piyashiri Ski Area",
  "稚内市こまどりスキー場": "Wakkanai Komadori Ski Area",
  "豊富温泉スキー場": "Toyotomi Onsen Ski Area",
  "音威富士スキー場": "Otoifuji Ski Area",
  "星野リゾート トマム": "Hoshino Resorts TOMAMU",
  "サホロリゾートスキー場": "Sahoro Resort",
  "日高国際スキー場": "Hidaka Kokusai Ski Area",
  "ルスツリゾート": "Rusutsu Resort",
  "ニセコHANAZONOリゾート": "Niseko HANAZONO Resort",
  "ニセコグラン・ヒラフ": "Niseko Tokyu Grand HIRAFU",
  "ニセコアンヌプリ国際スキー場": "Niseko Annupuri International Ski Area",
  "ニセコビレッジスキーリゾート": "Niseko Village Ski Resort",
  "ニセコモイワスキーリゾート": "Niseko Moiwa Ski Resort",
  "サンライバスキー場": "Sanlaiva Ski Area",
  "オロフレスキー場": "Orofure Ski Area",
  "今金町ピリカスキー場": "Imakane Pirika Ski Area",
  "グリーンピア大沼スキー場": "Greenpia Onuma Ski Area",
  "函館七飯スノーパーク": "Hakodate Nanae Snow Park",
  "知内町営スキー場": "Shiriuchi Municipal Ski Area",
  "えんがるロックバレー": "Engaru Rock Valley",
  "ノーザンアークリゾート": "Northern Arc Resort",
  "網走レークビュースキー場": "Abashiri Lake View Ski Area",
  "北見若松市民スキー場": "Kitami Wakamatsu Ski Area",
  "国設阿寒湖畔スキー場 ウタラ": "Lake Akan Utara Ski Area",
  "ぬかびら源泉郷スキー場": "Nukabira Gensenkyo Ski Area",
  "斜里町ウナベツスキー場": "Shari Unabetsu Ski Area",
  "紋別市営大山スキー場": "Mombetsu Oyama Ski Area",
  "湧別町五鹿山スキー場": "Yubetsu Gokazan Ski Area",
  "北見市留辺蘂町八方台スキー場": "Kitami Rubeshibe Happodai Ski Area",
  "メムロスキー場": "Memuro Ski Area",
  "美幌町リリー山スキー場": "Bihoro Lilyyama Ski Area",
  "ダイナスティスキーリゾート": "Dynasty Ski Resort",
  "暑寒別岳スキー場": "Shokanbetsudake Ski Area"
};

const englishRegions: Readonly<Record<string, string>> = {
  "sapporo": "Greater Sapporo",
  "sorachi": "Sorachi",
  "asahikawa-furano": "Asahikawa & Furano",
  "dohoku": "Northern Hokkaido",
  "doo": "Central Hokkaido",
  "niseko-rusutsu": "Niseko & Rusutsu",
  "iburi": "Iburi",
  "donan": "Southern Hokkaido",
  "doto": "Eastern Hokkaido"
};

export function englishResortName(name: string): string | undefined {
  return Object.hasOwn(englishResorts, name) ? englishResorts[name] : undefined;
}

export function resortLabel(locale: Locale, resort: { name: string; display_name: string }) {
  return (locale === "en" && englishResortName(resort.name)) || resort.display_name;
}

export function regionLabel(locale: Locale, region: { code: string; name: string }) {
  return locale === "en" && Object.hasOwn(englishRegions, region.code) ? englishRegions[region.code] : region.name;
}
