/**
 * Credit price table, read-only from the "ตารางราคา" Google Sheet through the
 * Apps Script (lib/scriptApi.ts → fetchSheetCsv), which checks the caller's sign-in.
 * The last successful fetch is cached in localStorage as an offline fallback.
 */

import { parseCSV } from "./csv";
import { fetchSheetCsv } from "./scriptApi";

const CACHE_KEY      = "credit-price-table-v1";

export type RequestTypeKey =
  | "new" | "reuse" | "addImage" | "addVideo" | "fixDesign" | "fixBrief";

/** groups shown as columns in the request-type picker */
export const REQUEST_GROUPS: { key: "new" | "extend" | "fix"; label: string }[] = [
  { key: "new",    label: "งานใหม่" },
  { key: "extend", label: "ต่อยอดจากงานที่มี" },
  { key: "fix",    label: "แก้งานที่ส่งแล้ว" },
];

export const REQUEST_TYPES: {
  key: RequestTypeKey; label: string; hint: string; pct: string; group: (typeof REQUEST_GROUPS)[number]["key"];
}[] = [
  { key: "new",       label: "ออกแบบใหม่",       hint: "ออกแบบใหม่ทั้งหมด ยังไม่เคยมีมาก่อน",               pct: "100%", group: "new" },
  { key: "reuse",     label: "ใช้ของเดิม",       hint: "เอางานที่มีอยู่แล้วมาปรับเป็นชิ้นใหม่",               pct: "50%",  group: "new" },
  { key: "addImage",  label: "ขอเพิ่มภาพ",       hint: "ภาพที่ทำเสร็จแล้ว ขอเพิ่มขนาดหรือภาษา",              pct: "15%",  group: "extend" },
  { key: "addVideo",  label: "ขอเพิ่มวิดีโอ",    hint: "วิดีโอที่ทำเสร็จแล้ว ขอเพิ่มขนาดหรือภาษา",            pct: "50%",  group: "extend" },
  { key: "fixDesign", label: "ปรับแก้ (ดีไซน์)", hint: "แก้เล็กน้อยในดีไซน์เดิม บรีฟไม่เปลี่ยน",              pct: "25%",  group: "fix" },
  { key: "fixBrief",  label: "ปรับแก้ (เปลี่ยนบรีฟ)", hint: "เปลี่ยนบรีฟ ทำใหม่ตามแนวทางใหม่",              pct: "100%", group: "fix" },
];

export interface PriceItem {
  code: string;      // M1, M2, ... A7
  category: string;  // group heading from the sheet
  name: string;
  unit: string;      // e.g. "General (1 img)"
  /** credit per piece for each request type; null = not available ("-") */
  credits: Record<RequestTypeKey, number | null>;
  /** the "อื่นๆ" choice added by otherItem(), not a row of the sheet */
  other?: boolean;
}

// Sheet columns (0-based): 0 category, 1 code, 2 name, 3 unit, then other columns (Weight, Work Time, …)
// and six credit columns starting under the "Credit (1 Piece)" heading — found by name, since columns get added.
const COL_ORDER: RequestTypeKey[] = ["new", "reuse", "addImage", "addVideo", "fixDesign", "fixBrief"];

function oneLine(s: string) {
  return s.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim();
}

function toCredit(raw: string | undefined): number | null {
  const v = (raw ?? "").trim();
  if (!v || v === "-") return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** First column of the six credit columns: the cell whose heading starts with "Credit" (5 in the old layout). */
function creditColumn(rows: string[][]): number {
  for (const r of rows) {
    if (/^[MA]\d+$/.test((r[1] ?? "").trim())) break; // headings sit above the first item
    const i = r.findIndex((c) => /^credit\b/i.test(c.trim()));
    if (i >= 0) return i;
  }
  return 5;
}

export function parsePriceTable(csv: string): PriceItem[] {
  const items: PriceItem[] = [];
  let category = "";
  let lastName = "";
  const rows = parseCSV(csv);
  const first = creditColumn(rows);
  for (const r of rows) {
    const code = (r[1] ?? "").trim();
    if (!/^[MA]\d+$/.test(code)) continue;
    if (oneLine(r[0] ?? "")) category = oneLine(r[0]);
    // Rows like M17 / M23 / M30 leave the name blank → same task family as the row above
    const name = oneLine(r[2] ?? "") || lastName;
    lastName = name;
    const credits = {} as Record<RequestTypeKey, number | null>;
    COL_ORDER.forEach((k, i) => { credits[k] = toCredit(r[first + i]); });
    if (credits.new === null) continue; // unusable row
    items.push({ code, category, name, unit: oneLine(r[3] ?? ""), credits });
  }
  return items;
}

/** Items temporarily not offered in the request form (all "A" drawing/character items). Remove a prefix to turn them back on. */
const HIDDEN_PREFIXES = ["A"];
const isOffered = (item: PriceItem) => !HIDDEN_PREFIXES.some((p) => item.code.startsWith(p));

export async function fetchPriceTable(): Promise<PriceItem[]> {
  try {
    const items = parsePriceTable(await fetchSheetCsv("price"));
    if (items.length === 0) throw new Error("empty");
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(items)); } catch { /* ignore */ }
    return items.filter(isOffered);
  } catch (err) {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) return (JSON.parse(cached) as PriceItem[]).filter(isOffered);
    } catch { /* ignore */ }
    throw err;
  }
}

/**
 * "อื่นๆ": work not in the price table — counted as 0 until the design team prices it.
 * Its code follows the table's last M number (M34 → M35).
 */
export function otherItem(items: PriceItem[]): PriceItem {
  const last = Math.max(0, ...items.filter((p) => /^M\d+$/.test(p.code)).map((p) => parseInt(p.code.slice(1), 10)));
  return {
    code: `M${last + 1}`, category: "อื่นๆ", name: "อื่นๆ", unit: "ไม่มีในตาราง · ทีมดีไซน์ประเมินเครดิตให้", other: true,
    credits: { new: 0, reuse: 0, addImage: 0, addVideo: 0, fixDesign: 0, fixBrief: 0 },
  };
}

export function unitCredit(item: PriceItem | undefined, type: RequestTypeKey): number | null {
  return item ? item.credits[type] : null;
}

/** credit = price per piece × qty, rounded to 2 decimals */
export function lineCredit(item: PriceItem | undefined, type: RequestTypeKey, qty: number): number {
  const unit = unitCredit(item, type);
  if (unit === null || !(qty > 0)) return 0;
  return Math.round(unit * qty * 100) / 100;
}

/** Map a price-table item to the Notion "ประเภทของงาน" option it belongs to. */
export function workTypeOf(code: string): string {
  const n = parseInt(code.slice(1), 10);
  if (code[0] === "A") return "Other";
  if ([3, 4, 7, 8, 9].includes(n)) return "Banner/Banner Ads";
  if ([1, 2].includes(n)) return "Logo";
  if ([5, 18, 19, 20].includes(n)) return "Icon";
  if ([14, 15].includes(n)) return "Photography/Retouch";
  if ([16, 17].includes(n)) return "Present";
  if (n === 28) return "Sound/Edit Sound";
  if (n === 21 || (n >= 22 && n <= 33)) return "Storyboard/VDO";
  if (n === 34) return "Merch";
  if (n === 35 || n === 36) return "Research";
  return "Other";
}

// Thai search keywords, matched against each item's English name/unit/category.
const THAI_KEYWORDS: [RegExp, string][] = [
  [/banner/i, "แบนเนอร์ บานเนอร์ ป้าย"],
  [/logo/i, "โลโก้ ตราสัญลักษณ์"],
  [/theme|\bci\b/i, "ธีม ซีไอ แบรนด์ อัตลักษณ์"],
  [/icon/i, "ไอคอน ไอค่อน"],
  [/shop/i, "ร้าน ร้านค้า ช็อป"],
  [/\bapp\b/i, "แอป แอพ แอปพลิเคชัน"],
  [/social profile/i, "โซเชียล โปรไฟล์ โปรไฟล์"],
  [/ads/i, "โฆษณา แอด"],
  [/\bkv\b|key visual/i, "เควี คีย์วิชวล หลัก"],
  [/album|\bset\b/i, "อัลบั้ม ชุด เซ็ต"],
  [/printing|name card|backdrop|stand|counter|rollup|uniform/i, "สิ่งพิมพ์ พิมพ์ นามบัตร การ์ด แบ็คดรอป สแตนดี้ เคาน์เตอร์ โรลอัพ ยูนิฟอร์ม"],
  [/infographic|catalog/i, "อินโฟกราฟิก อินโฟกราฟฟิก แคตตาล็อก แคตาล็อก"],
  [/photograph|retouch/i, "ถ่ายภาพ ภาพถ่าย ถ่ายรูป รีทัช แต่งภาพ โฟโต้"],
  [/presentation/i, "พรีเซนเทชัน พรีเซนต์ นำเสนอ สไลด์ พาวเวอร์พอยต์ ppt"],
  [/story ?board/i, "สตอรี่บอร์ด สตอรี่ บอร์ด"],
  [/vdo|video/i, "วิดีโอ วีดีโอ คลิป ตัดต่อ"],
  [/story/i, "สตอรี่ เรื่องราว"],
  [/motion/i, "โมชั่น โมชัน เคลื่อนไหว"],
  [/gif/i, "จีไอเอฟ กิฟ"],
  [/short|loop/i, "สั้น ลูป ช็อต"],
  [/highlight|tournament/i, "ไฮไลท์ ทัวร์นาเมนต์ แข่ง"],
  [/sound/i, "เสียง ซาวด์ ตัดต่อเสียง"],
  [/generate ai|gen ai|update ai/i, "เอไอ เจน เจนเนอเรท ai ปัญญาประดิษฐ์"],
  [/character/i, "ตัวละคร คาแรคเตอร์ แคแรคเตอร์"],
  [/costume/i, "เครื่องแต่งกาย คอสตูม ชุด"],
  [/background/i, "พื้นหลัง แบคกราวด์ ฉากหลัง"],
  [/merch/i, "เมิร์ช สินค้า เสื้อ ของที่ระลึก"],
  [/research|ref,/i, "รีเสิร์ช ค้นคว้า วิจัย อ้างอิง ref มู้ด โทน"],
  [/high details/i, "ละเอียด สูง ไฮดีเทล"],
  [/full day|outside|ยืมคน/i, "นอกสถานที่ ยืมคน เต็มวัน"],
  [/design/i, "ออกแบบ ดีไซน์"],
];

/** Thai words that should find this item when searching. */
export function thaiKeywords(item: PriceItem): string {
  const text = `${item.name} ${item.unit} ${item.category}`;
  return THAI_KEYWORDS.filter(([re]) => re.test(text)).map(([, w]) => w).join(" ");
}
