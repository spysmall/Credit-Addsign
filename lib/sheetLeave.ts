import { TEAM_MEMBERS } from "@/lib/team";
import { fetchSheetCsv } from "./scriptApi";


function parseCSV(text: string): Record<string, string>[] {
  const lines = text.trim().split("\n");
  if (lines.length < 2) return [];
  const headers = lines[0].split('","').map((c) => c.replace(/^"|"$/g, ""));
  return lines.slice(1).map((line) => {
    const cols = line.split('","').map((c) => c.replace(/^"|"$/g, ""));
    const row: Record<string, string> = {};
    headers.forEach((h, i) => (row[h] = cols[i] ?? ""));
    return row;
  });
}

export async function fetchLeaveHours(
  year: number,
  month: number
): Promise<Record<string, number>> {
  const text = await fetchSheetCsv("leave");

  const rows = parseCSV(text);
  const result: Record<string, number> = {};
  const seen = new Set<string>();

  for (const row of rows) {
    if (row["ทีม"] !== "Media") continue;
    if (row["สถานะ"] !== "approved") continue;

    // วันเริ่ม: "2026-12-04" (the sheet now) or D/M/YYYY like "19/1/2026" (older display format)
    const start = (row["วันเริ่ม"] ?? "").trim();
    const iso = start.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    const dmy = start.split("/");
    const rowYear  = iso ? parseInt(iso[1], 10) : dmy.length >= 3 ? parseInt(dmy[2], 10) : NaN;
    const rowMonth = iso ? parseInt(iso[2], 10) : dmy.length >= 3 ? parseInt(dmy[1], 10) : NaN;
    if (rowMonth !== month || rowYear !== year) continue;

    // deduplicate by leave ID
    const leaveId = row["เลขที่ใบลา"]?.trim();
    if (leaveId && seen.has(leaveId)) continue;
    if (leaveId) seen.add(leaveId);

    const nickname = row["ชื่อเล่น"]?.trim();
    const member = TEAM_MEMBERS.find((m) => m.nickname === nickname);
    if (!member) continue;

    const days = parseFloat(row["จำนวนวัน"]) || 0;
    result[member.id] = (result[member.id] ?? 0) + days * 8;
  }

  return result;
}
