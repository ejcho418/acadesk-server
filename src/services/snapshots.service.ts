import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { AppUser } from "../types/auth.types";
import type { SnapshotRow } from "../types/database.types";
import HttpError from "../utils/httpError";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
// 학원은 한국 시간 기준으로 달을 셉니다. DB 함수와 같은 기준입니다.
export const currentMonth = (now = new Date()) =>
  new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 7);

async function takerNames(rows: SnapshotRow[]) {
  const ids = [...new Set(rows.flatMap((r) => (r.taken_by ? [r.taken_by] : [])))];
  const names = new Map<string, string>();
  if (!ids.length) return names;
  const { data, error } = await getSupabase().from("profiles").select("id,name").in("id", ids);
  if (error) throwDatabaseError(error);
  (data ?? []).forEach((p) => names.set(p.id, p.name));
  return names;
}
function summary(row: SnapshotRow, names: Map<string, string>) {
  return {
    month: row.month,
    takenAt: row.taken_at,
    takenBy: row.taken_by ? (names.get(row.taken_by) ?? "") : "",
    source: row.source,
    studentCount: row.student_count,
  };
}

// 이번 달 스냅샷을 만들거나(이미 있으면 덮어씀) 돌려줍니다. 지난달 이전은 DB가 수정·삭제를 막습니다.
export async function takeSnapshot(actor: AppUser, source: "manual" | "auto" = "manual") {
  const { data, error } = await getSupabase().rpc("take_acadesk_snapshot", {
    p_user_id: actor.id,
    p_source: source,
  });
  if (error) throwDatabaseError(error);
  const row = data![0];
  return summary(row, await takerNames([row]));
}

// 목록을 열 때 이번 달 스냅샷이 아직 없으면 자동으로 하나 만들어 달마다 빠짐없이 쌓이게 합니다.
export async function listSnapshots(actor: AppUser) {
  const db = getSupabase();
  const query = () =>
    db.from("student_snapshots").select("month,taken_at,taken_by,source,student_count").order("month", { ascending: false }).limit(240);
  let { data, error } = await query();
  if (error) throwDatabaseError(error);
  if (!(data ?? []).some((r) => r.month === currentMonth())) {
    await takeSnapshot(actor, "auto");
    ({ data, error } = await query());
    if (error) throwDatabaseError(error);
  }
  const rows = (data ?? []) as SnapshotRow[];
  const names = await takerNames(rows);
  return rows.map((r) => summary(r, names));
}

export async function getSnapshot(month: string) {
  if (!MONTH.test(month)) throw new HttpError(400, "월은 2026-11 형식이어야 합니다.");
  const { data, error } = await getSupabase().from("student_snapshots").select("*").eq("month", month).maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "그 달의 스냅샷이 없습니다.");
  return { ...summary(data, await takerNames([data])), students: data.students };
}
