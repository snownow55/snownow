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

// Canonical Japanese names stay unchanged in routes, posts and storage.
type PlaceNames = Record<"zh-Hans" | "zh-Hant", string> & { aliases?: readonly string[] };
const chineseResorts: Readonly<Record<string, PlaceNames>> = {
  "さっぽろばんけい": { "zh-Hans": "札幌 Bankei 滑雪场", "zh-Hant": "札幌 Bankei 滑雪場", aliases: ["札幌盤溪", "札幌盘溪", "札幌ばんけい"] },
  "サッポロテイネ": { "zh-Hans": "札幌手稻滑雪场", "zh-Hant": "札幌手稻滑雪場" },
  "Fu'sスノーエリア": { "zh-Hans": "Fu’s 滑雪场", "zh-Hant": "Fu’s 滑雪場" },
  "札幌国際スキー場": { "zh-Hans": "札幌国际滑雪场", "zh-Hant": "札幌國際滑雪場" },
  "キロロ": { "zh-Hans": "Kiroro 滑雪场", "zh-Hant": "Kiroro 滑雪場", aliases: ["キロロスノーワールド", "喜乐乐", "喜樂樂"] },
  "オーンズ": { "zh-Hans": "Snow Cruise Onze 滑雪场", "zh-Hant": "Snow Cruise Onze 滑雪場" },
  "朝里川温泉スキー場": { "zh-Hans": "朝里川温泉滑雪场", "zh-Hant": "朝里川溫泉滑雪場" },
  "小樽天狗山スキー場": { "zh-Hans": "小樽天狗山滑雪场", "zh-Hant": "小樽天狗山滑雪場" },
  "コンサドーレ仁木スキーパーク": { "zh-Hans": "Consadole 仁木滑雪公园", "zh-Hant": "Consadole 仁木滑雪公園" },
  "北長沼スキー場": { "zh-Hans": "北长沼滑雪场", "zh-Hant": "北長沼滑雪場" },
  "マウントレースイ": { "zh-Hans": "夕张 Mount Racey 滑雪场", "zh-Hant": "夕張 Mount Racey 滑雪場", aliases: ["夕張滑雪場", "夕张滑雪场"] },
  "中山峠スキー場": { "zh-Hans": "中山岭滑雪场", "zh-Hant": "中山嶺滑雪場" },
  "札幌藻岩山スキー場": { "zh-Hans": "札幌藻岩山滑雪场", "zh-Hant": "札幌藻岩山滑雪場" },
  "北海道グリーンランド": { "zh-Hans": "北海道 Greenland 滑雪场", "zh-Hant": "北海道 Greenland 滑雪場" },
  "萩の山スキー場": { "zh-Hans": "萩之山市民滑雪场", "zh-Hant": "萩之山市民滑雪場" },
  "桂沢国設スキー場": { "zh-Hans": "桂泽国设滑雪场", "zh-Hant": "桂澤國設滑雪場" },
  "美唄国設スキー場": { "zh-Hans": "美呗国设滑雪场", "zh-Hant": "美唄國設滑雪場" },
  "かもい岳スキー場": { "zh-Hans": "Kamoi 岳国际滑雪场", "zh-Hant": "Kamoi 岳國際滑雪場" },
  "ASHIMOI KANKO 高穂スキー場": { "zh-Hans": "ASHIMOI KANKO 高穗滑雪场", "zh-Hant": "ASHIMOI KANKO 高穗滑雪場" },
  "サンタプレゼントパーク": { "zh-Hans": "Santa Present Park 滑雪场", "zh-Hant": "Santa Present Park 滑雪場" },
  "カムイスキーリンクス": { "zh-Hans": "神威滑雪场", "zh-Hant": "神威滑雪場", aliases: ["Kamui", "神威"] },
  "キャンモアスキービレッジ": { "zh-Hans": "Canmore 滑雪村", "zh-Hant": "Canmore 滑雪村" },
  "ぴっぷスキー場": { "zh-Hans": "比布滑雪场", "zh-Hant": "比布滑雪場" },
  "旭岳ロープウェイ": { "zh-Hans": "旭岳缆车", "zh-Hant": "旭岳纜車" },
  "大雪山黒岳スキー場": { "zh-Hans": "大雪山黑岳滑雪场", "zh-Hant": "大雪山黑岳滑雪場", aliases: ["黒岳", "黑岳"] },
  "富良野スキー場": { "zh-Hans": "富良野滑雪场", "zh-Hant": "富良野滑雪場" },
  "国設南ふらのスキー場": { "zh-Hans": "国设南富良野滑雪场", "zh-Hant": "國設南富良野滑雪場" },
  "和寒東山スキー場": { "zh-Hans": "和寒东山滑雪场", "zh-Hant": "和寒東山滑雪場" },
  "ほろたちスキー場": { "zh-Hans": "Horotachi 滑雪场", "zh-Hant": "Horotachi 滑雪場" },
  "士別日向スキー場": { "zh-Hans": "士别日向滑雪场", "zh-Hant": "士別日向滑雪場" },
  "名寄ピヤシリスキー場": { "zh-Hans": "名寄 Piyashiri 滑雪场", "zh-Hant": "名寄 Piyashiri 滑雪場" },
  "稚内市こまどりスキー場": { "zh-Hans": "稚内市 Komadori 滑雪场", "zh-Hant": "稚內市 Komadori 滑雪場" },
  "豊富温泉スキー場": { "zh-Hans": "丰富温泉滑雪场", "zh-Hant": "豐富溫泉滑雪場" },
  "音威富士スキー場": { "zh-Hans": "音威富士滑雪场", "zh-Hant": "音威富士滑雪場" },
  "星野リゾート トマム": { "zh-Hans": "星野TOMAMU度假村", "zh-Hant": "星野TOMAMU度假村", aliases: ["星野度假村", "托马姆", "托瑪姆"] },
  "サホロリゾートスキー場": { "zh-Hans": "Sahoro 度假村滑雪场", "zh-Hant": "Sahoro 度假村滑雪場" },
  "日高国際スキー場": { "zh-Hans": "日高国际滑雪场", "zh-Hant": "日高國際滑雪場" },
  "ルスツリゾート": { "zh-Hans": "留寿都度假村", "zh-Hant": "留壽都度假村", aliases: ["Rusutsu", "留寿都滑雪场", "留壽都滑雪場"] },
  "ニセコHANAZONOリゾート": { "zh-Hans": "新雪谷花园度假村", "zh-Hant": "新雪谷花園度假村", aliases: ["二世古", "二世谷", "Niseko", "二世古花园度假村", "二世古花園度假村", "二世谷花园度假村", "二世谷花園度假村"] },
  "ニセコグラン・ヒラフ": { "zh-Hans": "新雪谷东急 Grand HIRAFU", "zh-Hant": "新雪谷東急 Grand HIRAFU", aliases: ["二世古", "二世谷", "Niseko", "二世古东急 Grand HIRAFU", "二世古東急 Grand HIRAFU", "二世谷东急 Grand HIRAFU", "二世谷東急 Grand HIRAFU"] },
  "ニセコアンヌプリ国際スキー場": { "zh-Hans": "新雪谷安努普利国际滑雪场", "zh-Hant": "新雪谷安努普利國際滑雪場", aliases: ["二世古", "二世谷", "Niseko", "二世古安努普利国际滑雪场", "二世古安努普利國際滑雪場", "二世谷安努普利国际滑雪场", "二世谷安努普利國際滑雪場"] },
  "ニセコビレッジスキーリゾート": { "zh-Hans": "新雪谷村滑雪度假村", "zh-Hant": "新雪谷村滑雪度假村", aliases: ["二世古", "二世谷", "Niseko", "二世古村滑雪度假村", "二世谷村滑雪度假村"] },
  "ニセコモイワスキーリゾート": { "zh-Hans": "新雪谷 Moiwa 滑雪场", "zh-Hant": "新雪谷 Moiwa 滑雪場", aliases: ["二世古", "二世谷", "Niseko", "二世古 Moiwa 滑雪场", "二世古 Moiwa 滑雪場", "二世谷 Moiwa 滑雪场", "二世谷 Moiwa 滑雪場"] },
  "サンライバスキー場": { "zh-Hans": "Karurusu 温泉 Sanlaiva 滑雪场", "zh-Hant": "Karurusu 溫泉 Sanlaiva 滑雪場", aliases: ["カルルス温泉"] },
  "オロフレスキー場": { "zh-Hans": "Orofure 滑雪场", "zh-Hant": "Orofure 滑雪場" },
  "今金町ピリカスキー場": { "zh-Hans": "今金町 Pirika 滑雪场", "zh-Hant": "今金町 Pirika 滑雪場" },
  "グリーンピア大沼スキー場": { "zh-Hans": "Greenpia 大沼滑雪场", "zh-Hant": "Greenpia 大沼滑雪場" },
  "函館七飯スノーパーク": { "zh-Hans": "函馆七饭滑雪公园", "zh-Hant": "函館七飯滑雪公園" },
  "知内町営スキー場": { "zh-Hans": "知内町营滑雪场", "zh-Hant": "知內町營滑雪場" },
  "えんがるロックバレー": { "zh-Hans": "远轻 Rock Valley 滑雪场", "zh-Hant": "遠輕 Rock Valley 滑雪場" },
  "ノーザンアークリゾート": { "zh-Hans": "Northern Arc 度假村滑雪场", "zh-Hant": "Northern Arc 度假村滑雪場" },
  "網走レークビュースキー場": { "zh-Hans": "网走湖景滑雪场", "zh-Hant": "網走湖景滑雪場" },
  "北見若松市民スキー場": { "zh-Hans": "北见若松市民滑雪场", "zh-Hant": "北見若松市民滑雪場" },
  "国設阿寒湖畔スキー場 ウタラ": { "zh-Hans": "国设阿寒湖畔 Utara 滑雪场", "zh-Hant": "國設阿寒湖畔 Utara 滑雪場" },
  "ぬかびら源泉郷スキー場": { "zh-Hans": "糠平源泉乡滑雪场", "zh-Hant": "糠平源泉鄉滑雪場" },
  "斜里町ウナベツスキー場": { "zh-Hans": "斜里 Unabetsu 滑雪场", "zh-Hant": "斜里 Unabetsu 滑雪場" },
  "紋別市営大山スキー場": { "zh-Hans": "纹别市营大山滑雪场", "zh-Hant": "紋別市營大山滑雪場" },
  "湧別町五鹿山スキー場": { "zh-Hans": "涌别町五鹿山滑雪场", "zh-Hant": "湧別町五鹿山滑雪場" },
  "北見市留辺蘂町八方台スキー場": { "zh-Hans": "北见市留边蘂町八方台滑雪场", "zh-Hant": "北見市留邊蘂町八方台滑雪場" },
  "メムロスキー場": { "zh-Hans": "芽室滑雪场", "zh-Hant": "芽室滑雪場" },
  "美幌町リリー山スキー場": { "zh-Hans": "美幌町 Lily 山滑雪场", "zh-Hant": "美幌町 Lily 山滑雪場" },
  "ダイナスティスキーリゾート": { "zh-Hans": "Dynasty 滑雪场", "zh-Hant": "Dynasty 滑雪場" },
  "暑寒別岳スキー場": { "zh-Hans": "暑寒别岳滑雪场", "zh-Hant": "暑寒別岳滑雪場" },
};

const chineseRegions: Readonly<Record<string, PlaceNames>> = {
  "sapporo": { "zh-Hans": "札幌周边", "zh-Hant": "札幌周邊" },
  "sorachi": { "zh-Hans": "空知", "zh-Hant": "空知" },
  "asahikawa-furano": { "zh-Hans": "旭川与富良野", "zh-Hant": "旭川與富良野" },
  "dohoku": { "zh-Hans": "道北", "zh-Hant": "道北" },
  "doo": { "zh-Hans": "道央", "zh-Hant": "道央" },
  "niseko-rusutsu": { "zh-Hans": "新雪谷与留寿都", "zh-Hant": "新雪谷與留壽都" },
  "iburi": { "zh-Hans": "胆振", "zh-Hant": "膽振" },
  "donan": { "zh-Hans": "道南", "zh-Hant": "道南" },
  "doto": { "zh-Hans": "道东", "zh-Hant": "道東" },
};

export function resortSearchNames(name: string): string[] {
  const names = Object.hasOwn(chineseResorts, name) ? chineseResorts[name] : undefined;
  const english = englishResortName(name);
  return [...(english ? [english] : []),
    ...(names ? [names["zh-Hans"], names["zh-Hant"], ...(names.aliases ?? [])] : [])];
}

export function englishResortName(name: string): string | undefined {
  return Object.hasOwn(englishResorts, name) ? englishResorts[name] : undefined;
}

export function resortLabel(locale: Locale, resort: { name: string; display_name: string }) {
  if ((locale === "zh-Hans" || locale === "zh-Hant") && Object.hasOwn(chineseResorts, resort.name)) return chineseResorts[resort.name][locale];
  return (locale === "en" && englishResortName(resort.name)) || resort.display_name;
}

export function regionLabel(locale: Locale, region: { code: string; name: string }) {
  if ((locale === "zh-Hans" || locale === "zh-Hant") && Object.hasOwn(chineseRegions, region.code)) return chineseRegions[region.code][locale];
  return locale === "en" && Object.hasOwn(englishRegions, region.code) ? englishRegions[region.code] : region.name;
}
