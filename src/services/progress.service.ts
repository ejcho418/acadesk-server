import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { AppUser } from "../types/auth.types";
import type { ProgressRow } from "../types/database.types";
import HttpError from "../utils/httpError";
import { choiceField, dateField, numericId, objectBody, queryInt, queryText, textField } from "../utils/input";
import { visibleClassIds, visibleStudentIds } from "./access";
import { withTeachers } from "./classes.service";

const WEEK = "일월화수목금토";
const weekdayOf = (date: string) => WEEK[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
const dayRank = (days: string) => "월화수목금토일".indexOf(days[0] ?? "") + days.length / 100;
const hasContent = (r: Pick<ProgressRow, "att" | "book" | "range_text" | "hw" | "memo">) =>
  Boolean(r.att || r.book || r.range_text || r.hw || r.memo);

function must<T>(res: { data: T; error: unknown }): T {
  if (res.error) throwDatabaseError(res.error as never);
  return res.data;
}

type Entry = { att: string; book: string; range: string; hw: string; memo: string };
const recordOf = (r: ProgressRow): Entry => ({ att: r.att, book: r.book, range: r.range_text, hw: r.hw, memo: r.memo });

// 그 날짜(요일)에 수업이 있는 반과, 반마다 그날 앉는 학생. 요일 한정(수만)이 다른 요일이면 빠지고, ta·〃 칸·퇴원생은 세지 않습니다.
// scope=mine이면 내가 맡은 반만, all이면 원장·실장은 전체 반(선생은 항상 맡은 반만)입니다.
export async function listSessions(actor: AppUser, query: { date?: unknown; scope?: unknown }) {
  const date = dateField(queryText(query.date), "date");
  const wd = weekdayOf(date);
  const scope = queryText(query.scope) === "all" ? "all" : "mine";
  const db = getSupabase();
  const visible = await visibleClassIds(actor);
  const classes = (must(await db.from("classes").select("*").order("position").order("id")) ?? [])
    .filter((c) => c.days.includes(wd) && (visible === null || visible.includes(c.id)));
  const withTeachersList = await withTeachers(classes, actor.id);
  // 선생은 위에서 이미 맡은 반만 남았고, 원장·실장은 '내 반만'이면 내가 담당인 반만 남깁니다.
  const picked = withTeachersList.filter((c) => visible !== null || scope === "all" || c.mine);
  if (!picked.length) return [];
  const classIds = picked.map((c) => c.id);
  const seats = (must(await db.from("enrollments").select("student_id,class_id,cell_id,tag,created_at").in("class_id", classIds).order("created_at").order("student_id")) ?? [])
    .filter((e) => e.cell_id !== null);
  const cellIds = [...new Set(seats.map((e) => e.cell_id as number))];
  const cells = cellIds.length ? must(await db.from("tt_cells").select("id,row_id,same").in("id", cellIds)) ?? [] : [];
  const rowIds = [...new Set(cells.map((c) => c.row_id))];
  const rows = rowIds.length ? must(await db.from("tt_rows").select("id,label,position").in("id", rowIds)) ?? [] : [];
  const rowOfCell = new Map(cells.map((c) => [c.id, rows.find((r) => r.id === c.row_id)]));
  const studentIds = [...new Set(seats.map((e) => e.student_id))];
  const people = studentIds.length
    ? must(await db.from("students").select("id,name,school,grade,level,is_active").in("id", studentIds)) ?? []
    : [];
  const person = new Map(people.filter((s) => s.is_active).map((s) => [s.id, s]));
  const saved = must(await db.from("progress_records").select("*").eq("lesson_on", date).in("class_id", classIds)) ?? [];
  // 직전 수업의 교재·범위(처음 열 때 교재를 미리 채우고, 범위 칸에 지난번 범위를 보여 줍니다)
  const history = studentIds.length
    ? must(await db.from("progress_records").select("student_id,lesson_on,book,range_text,att,hw,memo").in("student_id", studentIds).order("lesson_on", { ascending: false }).limit(3000)) ?? []
    : [];
  const prevOf = new Map<number, { date: string; book: string; range: string }>();
  for (const h of history) {
    if (h.lesson_on >= date || !hasContent(h) || prevOf.has(h.student_id)) continue;
    prevOf.set(h.student_id, { date: h.lesson_on, book: h.book, range: h.range_text });
  }
  // 한 반(세로 칸)에도 시간 줄(3:30·5:00·7:00)마다 다른 학생이 앉으므로, 수업은 '반 × 시간 줄'마다 하나씩 나눕니다.
  return picked
    .flatMap((c) => {
      const mine = seats
        .filter((e) => e.class_id === c.id && person.has(e.student_id))
        .filter((e) => e.tag !== "ta" && !(/만$/.test(e.tag) && e.tag[0] !== wd))
        .filter((e) => !cells.find((x) => x.id === e.cell_id)?.same)
        .map((e) => ({ e, row: rowOfCell.get(e.cell_id as number) }))
        .sort((a, b) => (a.row?.position ?? 0) - (b.row?.position ?? 0) || (a.row?.id ?? 0) - (b.row?.id ?? 0));
      const seen = new Set<number>();
      const list = mine.filter(({ e }) => (seen.has(e.student_id) ? false : (seen.add(e.student_id), true)));
      const records = saved.filter((r) => r.class_id === c.id);
      const slots = new Map<number, { label: string; pos: number; items: typeof list }>();
      for (const it of list) {
        const key = it.row?.id ?? 0;
        if (!slots.has(key)) slots.set(key, { label: it.row?.label ?? "", pos: it.row?.position ?? 0, items: [] });
        slots.get(key)!.items.push(it);
      }
      return [...slots.entries()].map(([rowId, slot]) => {
        const mine = records.filter((r) => slot.items.some(({ e }) => e.student_id === r.student_id));
        const savedAt = mine.map((r) => r.saved_at).sort().at(-1) ?? null;
        return {
          classId: c.id,
          rowId,
          pos: slot.pos,
          days: c.days,
          room: c.room,
          teachers: c.teachers,
          mine: c.mine,
          first: slot.label,
          saved: mine.length > 0,
          savedAt,
          students: slot.items.map(({ e }) => {
            const s = person.get(e.student_id)!;
            const rec = records.find((r) => r.student_id === e.student_id);
            return {
              id: s.id, name: s.name, school: s.school, grade: s.grade, level: s.level,
              record: rec ? recordOf(rec) : { att: "", book: "", range: "", hw: "", memo: "" },
              prev: prevOf.get(e.student_id) ?? null,
            };
          }),
        };
      });
    })
    .filter((c) => c.students.length)
    // 같은 요일 묶음 안에서는 이른 시간 줄부터, 같은 시간이면 시간표의 왼쪽 반부터 보여 줍니다.
    .sort((a, b) => dayRank(a.days) - dayRank(b.days) || a.pos - b.pos)
    .map(({ pos: _pos, ...rest }) => rest);
}

// 한 수업(반 + 시간 줄 + 날짜)의 학생별 기록을 저장합니다. 요청에 들어 있는 학생의 그날 기록만 바꾸므로, 같은 반의 다른 시간 줄 기록은 그대로 남습니다. 같은 요청을 다시 보내도 결과가 같습니다.
export async function saveSession(actor: AppUser, value: unknown) {
  const input = objectBody(value);
  const classId = typeof input.classId === "number" && Number.isSafeInteger(input.classId) && input.classId > 0
    ? input.classId
    : (() => { throw new HttpError(400, "'classId'가 올바르지 않습니다."); })();
  const date = dateField(input.date, "date");
  if (!Array.isArray(input.students) || input.students.length > 200)
    throw new HttpError(400, "'students'는 학생별 기록 목록이어야 합니다.");
  const visible = await visibleClassIds(actor);
  if (visible !== null && !visible.includes(classId)) throw new HttpError(404, "반을 찾을 수 없습니다.");
  const db = getSupabase();
  const cls = must(await db.from("classes").select("id").eq("id", classId).maybeSingle());
  if (!cls) throw new HttpError(404, "반을 찾을 수 없습니다.");
  const seen = new Set<number>();
  const rows = input.students.map((raw) => {
    const r = objectBody(raw);
    const studentId = typeof r.studentId === "number" && Number.isSafeInteger(r.studentId) && r.studentId > 0
      ? r.studentId
      : (() => { throw new HttpError(400, "'studentId'가 올바르지 않습니다."); })();
    if (seen.has(studentId)) throw new HttpError(400, "같은 학생이 두 번 들어 있어요.");
    seen.add(studentId);
    const att = r.att === "출석" ? "" : choiceField<"" | "지각" | "결석">(r.att ?? "", "att", ["", "지각", "결석"]);
    return {
      class_id: classId, lesson_on: date, student_id: studentId, att,
      book: textField(r.book, "book", false, 120), range_text: textField(r.range, "range", false, 120),
      hw: textField(r.hw, "hw", false, 200), memo: textField(r.memo, "memo", false, 500),
      saved_by: actor.id,
    };
  });
  if (rows.length) {
    const known = must(await db.from("students").select("id").in("id", rows.map((r) => r.student_id))) ?? [];
    if (known.length !== rows.length) throw new HttpError(400, "없는 학생이 들어 있어요.");
  }
  if (rows.length) {
    const cleared = await db.from("progress_records").delete().eq("class_id", classId).eq("lesson_on", date).in("student_id", rows.map((r) => r.student_id));
    if (cleared.error) throwDatabaseError(cleared.error);
  }
  if (rows.length) {
    const made = await db.from("progress_records").insert(rows);
    if (made.error) throwDatabaseError(made.error);
  }
  return { saved: rows.length };
}

// 한 학생의 진도 내역(최근 것부터). 선생은 맡은 반의 학생만 볼 수 있습니다.
export async function studentProgress(actor: AppUser, rawId: string, query: { limit?: unknown }) {
  const id = numericId(rawId);
  const limit = queryInt(query.limit, "limit", 1, 200) ?? 30;
  const ids = await visibleStudentIds(actor);
  if (ids !== null && !ids.includes(id)) throw new HttpError(404, "학생을 찾을 수 없습니다.");
  const db = getSupabase();
  const found = must(await db.from("students").select("id").eq("id", id).maybeSingle());
  if (!found) throw new HttpError(404, "학생을 찾을 수 없습니다.");
  const records = (must(await db.from("progress_records").select("*").eq("student_id", id).order("lesson_on", { ascending: false }).limit(limit * 2)) ?? [])
    .filter(hasContent)
    .slice(0, limit);
  const classIds = [...new Set(records.map((r) => r.class_id))];
  const classes = classIds.length ? must(await db.from("classes").select("id,days,room").in("id", classIds)) ?? [] : [];
  return records.map((r) => {
    const c = classes.find((x) => x.id === r.class_id);
    return { date: r.lesson_on, classId: r.class_id, days: c?.days ?? "", room: c?.room ?? "", ...recordOf(r) };
  });
}
