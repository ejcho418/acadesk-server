import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { AppUser } from "../types/auth.types";
import type { ClassRow, EnrollmentRow, TtCellRow, TtRowRow } from "../types/database.types";
import HttpError from "../utils/httpError";
import { idList, numericId, objectBody, textField } from "../utils/input";
import { setTeachers, withTeachers } from "./classes.service";
import { visibleClassIds } from "./access";

const WEEK = "월화수목금토일";
const dayRank = (days: string) => WEEK.indexOf(days[0] ?? "") + days.length / 100;
const byDays = (a: string, b: string) => dayRank(a) - dayRank(b);

// 칸의 표시: 시작 시각(4:30) · 요일 한정(수만) · ta. 빈 값은 그냥 앉아 있다는 뜻입니다.
export function tagField(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || !/^(ta|\d{1,2}:\d{2}|[월화수목금토일]만)$/.test(value.trim()))
    throw new HttpError(400, "'tag'은(는) 4:30 같은 시작 시각이나 수만 같은 요일 한정이어야 합니다.");
  return value.trim();
}

type Col = ClassRow;
type Ctx = { cell: TtCellRow; row: TtRowRow; cols: Col[]; covered: number[] };

function must<T>(res: { data: T; error: unknown }): T {
  if (res.error) throwDatabaseError(res.error as never);
  return res.data;
}

// 한 요일 묶음의 반(세로 칸)을 왼쪽부터 순서대로
async function columnsOf(days: string): Promise<Col[]> {
  const found = await getSupabase().from("classes").select("*").match({ days }).order("position").order("id");
  return (await must(found)) ?? [];
}

async function cellContext(rawCellId: number): Promise<Ctx> {
  const db = getSupabase();
  const cell = await must(await db.from("tt_cells").select("*").eq("id", rawCellId).maybeSingle());
  if (!cell) throw new HttpError(404, "시간표 칸을 찾을 수 없습니다.");
  const row = await must(await db.from("tt_rows").select("*").eq("id", cell.row_id).maybeSingle());
  if (!row) throw new HttpError(404, "시간표 줄을 찾을 수 없습니다.");
  const cols = await columnsOf(row.days);
  const at = cols.findIndex((c) => c.id === cell.class_id);
  const covered = at < 0 ? [cell.class_id] : cols.slice(at, at + cell.span).map((c) => c.id);
  return { cell, row, cols, covered };
}

// 학생이 한 요일 묶음 안에서 앉아 있는 칸(없으면 null)
async function seatIn(studentId: number, days: string): Promise<number | null> {
  const db = getSupabase();
  const rows = await must(await db.from("tt_rows").select("id").match({ days }));
  if (!rows?.length) return null;
  const cells = await must(await db.from("tt_cells").select("id").in("row_id", rows.map((r) => r.id)));
  if (!cells?.length) return null;
  const mine = await must(
    await db.from("enrollments").select("cell_id").eq("student_id", studentId).in("cell_id", cells.map((c) => c.id)),
  );
  return mine?.[0]?.cell_id ?? null;
}

// 시간표에 앉은 요일을 학생의 등원 요일(attend_days)에 반영합니다. 요일 한정(수만)이 있으면 그 요일만 셉니다.
async function syncDays(studentIds: number[]) {
  const ids = [...new Set(studentIds)];
  if (!ids.length) return;
  const db = getSupabase();
  const seats = ((await must(await db.from("enrollments").select("student_id,cell_id,tag").in("student_id", ids))) ?? []).filter(
    (e) => e.cell_id !== null,
  );
  const cellIds = [...new Set(seats.map((e) => e.cell_id as number))];
  const cells = cellIds.length ? ((await must(await db.from("tt_cells").select("id,row_id").in("id", cellIds))) ?? []) : [];
  const rowIds = [...new Set(cells.map((c) => c.row_id))];
  const rows = rowIds.length ? ((await must(await db.from("tt_rows").select("id,days").in("id", rowIds))) ?? []) : [];
  const daysOfRow = new Map(rows.map((r) => [r.id, r.days]));
  const daysOfCell = new Map(cells.map((c) => [c.id, daysOfRow.get(c.row_id) ?? ""]));
  const result = new Map<number, Set<string>>();
  for (const e of seats) {
    const group = daysOfCell.get(e.cell_id as number) ?? "";
    const only = /^(.)만$/.exec(e.tag);
    const set = result.get(e.student_id) ?? new Set<string>();
    (only ? [only[1]!] : group.split("/")).filter(Boolean).forEach((d) => set.add(d));
    result.set(e.student_id, set);
  }
  // 시간표에 한 번도 앉지 않은 학생은 건드리지 않습니다.
  const byValue = new Map<string, number[]>();
  for (const [id, set] of result) {
    if (!set.size) continue;
    const value = [...WEEK].filter((d) => set.has(d)).join("/");
    byValue.set(value, [...(byValue.get(value) ?? []), id]);
  }
  for (const [value, list] of byValue) {
    const done = await db.from("students").update({ attend_days: value }).in("id", list);
    if (done.error) throwDatabaseError(done.error);
  }
}

// ── 조회 ─────────────────────────────────────────────

export async function getTimetable(actor: AppUser) {
  const db = getSupabase();
  const visible = await visibleClassIds(actor);
  const all = (await must(await db.from("classes").select("*").order("position").order("id"))) ?? [];
  const classes = all.filter((c) => c.days);
  const groupDays = [...new Set(classes.map((c) => c.days))].sort(byDays);
  const teacherInfo = await withTeachers(classes, actor.id);
  const infoOf = new Map(teacherInfo.map((c) => [c.id, c]));
  const rowsAll = (await must(await db.from("tt_rows").select("*").order("position").order("id"))) ?? [];
  const cellsAll = rowsAll.length
    ? ((await must(await db.from("tt_cells").select("*").in("row_id", rowsAll.map((r) => r.id)).order("id"))) ?? [])
    : [];
  const seats = cellsAll.length
    ? ((await must(
        await db.from("enrollments").select("student_id,cell_id,tag,created_at").in("cell_id", cellsAll.map((c) => c.id)).order("created_at").order("student_id"),
      )) ?? [])
    : [];
  const studentIds = [...new Set(seats.map((e) => e.student_id))];
  const found = studentIds.length
    ? ((await must(await db.from("students").select("id,name,school,grade,level,partner,is_active").in("id", studentIds))) ?? [])
    : [];
  const people = new Map(found.filter((s) => s.is_active).map((s) => [s.id, s]));

  const groups = groupDays.map((days) => {
    const cols = classes.filter((c) => c.days === days);
    const shown = visible === null ? cols : cols.filter((c) => visible.includes(c.id));
    const shownIds = new Set(shown.map((c) => c.id));
    const rows = rowsAll
      .filter((r) => r.days === days)
      .map((row) => {
        const cells = cellsAll
          .filter((c) => c.row_id === row.id)
          .flatMap((cell) => {
            const at = cols.findIndex((c) => c.id === cell.class_id);
            const covered = (at < 0 ? [cell.class_id] : cols.slice(at, at + cell.span).map((c) => c.id)).filter((id) => shownIds.has(id));
            if (!covered.length) return [];
            const anchor = covered[0]!;
            return [{
              id: cell.id,
              classId: anchor,
              span: covered.length,
              same: cell.same,
              students: seats
                // 합친 칸은 학생이 반마다 한 줄씩 있으므로 한 번만 셉니다.
                .filter((e, i, all) => e.cell_id === cell.id && people.has(e.student_id) && all.findIndex((x) => x.cell_id === cell.id && x.student_id === e.student_id) === i)
                .map((e) => {
                  const s = people.get(e.student_id)!;
                  return { id: s.id, name: s.name, school: s.school, grade: s.grade, level: s.level, partner: s.partner, tag: e.tag };
                }),
            }];
          })
          .sort((a, b) => shown.findIndex((c) => c.id === a.classId) - shown.findIndex((c) => c.id === b.classId));
        return { id: row.id, label: row.label, position: row.position, cells };
      })
      .filter((r) => r.cells.length);
    return {
      days,
      columns: shown.map((c) => {
        const info = infoOf.get(c.id);
        return { classId: c.id, name: c.name, room: c.room, position: c.position, teachers: info?.teachers ?? [], mine: info?.mine ?? false };
      }),
      rows,
    };
  }).filter((g) => g.columns.length);
  const base = await must(await db.from("timetable_baseline").select("id").eq("id", 1).maybeSingle());
  return { groups, hasBaseline: Boolean(base) };
}

// ── 기본 시간표(처음 고치기 직전의 모습) ─────────────────

type BaselineData = {
  classes: { id: number; room: string; teacherIds: number[] }[];
  rows: { days: string; position: number; label: string; cells: { classId: number; span: number; same: boolean; students: { studentId: number; tag: string }[] }[] }[];
};

async function currentData(): Promise<BaselineData> {
  const db = getSupabase();
  const classes = ((await must(await db.from("classes").select("id,room,days").order("id"))) ?? []).filter((c) => c.days);
  const links = classes.length
    ? ((await must(await db.from("class_teachers").select("class_id,teacher_id").in("class_id", classes.map((c) => c.id)))) ?? [])
    : [];
  const rows = (await must(await db.from("tt_rows").select("*").order("position").order("id"))) ?? [];
  const cells = rows.length ? ((await must(await db.from("tt_cells").select("*").in("row_id", rows.map((r) => r.id)).order("id"))) ?? []) : [];
  const seats: Pick<EnrollmentRow, "student_id" | "cell_id" | "tag">[] = cells.length
    ? ((await must(await db.from("enrollments").select("student_id,cell_id,tag").in("cell_id", cells.map((c) => c.id)).order("created_at").order("student_id"))) ?? [])
    : [];
  return {
    classes: classes.map((c) => ({ id: c.id, room: c.room, teacherIds: links.filter((l) => l.class_id === c.id).map((l) => l.teacher_id) })),
    rows: rows.map((r) => ({
      days: r.days,
      position: r.position,
      label: r.label,
      cells: cells.filter((c) => c.row_id === r.id).map((c) => ({
        classId: c.class_id, span: c.span, same: c.same,
        students: seats.filter((e, i, all) => e.cell_id === c.id && all.findIndex((x) => x.cell_id === c.id && x.student_id === e.student_id) === i)
          .map((e) => ({ studentId: e.student_id, tag: e.tag })),
      })),
    })),
  };
}

// 고치기 전에 한 번만 저장합니다(이미 있으면 그대로 둡니다).
export async function captureBaseline() {
  const db = getSupabase();
  const have = await must(await db.from("timetable_baseline").select("id").eq("id", 1).maybeSingle());
  if (have) return;
  const saved = await db
    .from("timetable_baseline")
    .upsert({ id: 1, data: await currentData() }, { onConflict: "id", ignoreDuplicates: true });
  if (saved.error) throwDatabaseError(saved.error);
}

async function insertRowWithCells(days: string, position: number, label: string, cols: Col[]) {
  const db = getSupabase();
  const row = await must(await db.from("tt_rows").insert({ days, position, label }).select("*").single());
  if (cols.length) {
    const made = await db.from("tt_cells").insert(cols.map((c) => ({ row_id: row!.id, class_id: c.id })));
    if (made.error) throwDatabaseError(made.error);
  }
  return row!;
}

// 반(세로 칸)에 새 학생이 들어갈 자리: 그 반을 덮는 첫 번째 칸. 줄이 하나도 없으면 빈 줄을 만들어 둡니다.
async function firstCellFor(cls: Col, rowId?: number): Promise<Ctx> {
  const db = getSupabase();
  const rows = ((await must(await db.from("tt_rows").select("*").match({ days: cls.days }).order("position").order("id"))) ?? []).filter(
    (r) => rowId === undefined || r.id === rowId,
  );
  const cols = await columnsOf(cls.days);
  for (const row of rows) {
    const cells = (await must(await db.from("tt_cells").select("*").eq("row_id", row.id).order("id"))) ?? [];
    for (const cell of cells) {
      const at = cols.findIndex((c) => c.id === cell.class_id);
      const covered = at < 0 ? [cell.class_id] : cols.slice(at, at + cell.span).map((c) => c.id);
      if (!cell.same && covered.includes(cls.id)) return { cell, row, cols, covered };
    }
  }
  if (rowId !== undefined) throw new HttpError(404, "그 반에서 고를 수 있는 시간 줄이 없습니다.");
  const made = await insertRowWithCells(cls.days, 0, "", cols);
  const cell = await must(await db.from("tt_cells").select("*").match({ row_id: made.id, class_id: cls.id }).single());
  return { cell: cell!, row: made, cols, covered: [cls.id] };
}

async function seat(studentId: number, ctx: Ctx, tag: string) {
  const db = getSupabase();
  const made = await db.from("enrollments").upsert(
    ctx.covered.map((class_id) => ({ student_id: studentId, class_id, cell_id: ctx.cell.id, tag })),
    { onConflict: "student_id,class_id" },
  );
  if (made.error) throwDatabaseError(made.error);
}

// 반에 학생을 넣는 가장 쉬운 길(칸을 따로 고르지 않는 등록·반 배정): 그 반의 첫 칸에 앉힙니다.
export async function placeInClass(studentId: number, classId: number, rowId?: number) {
  const cls = await must(await getSupabase().from("classes").select("*").eq("id", classId).maybeSingle());
  if (!cls) throw new HttpError(404, "반을 찾을 수 없습니다.");
  if (!cls.days) {
    // 시간표에 올리지 않는 반: 수강만 기록합니다.
    const made = await getSupabase().from("enrollments").upsert({ student_id: studentId, class_id: classId }, { onConflict: "student_id,class_id", ignoreDuplicates: true });
    if (made.error) throwDatabaseError(made.error);
    return;
  }
  const already = await seatIn(studentId, cls.days);
  if (already !== null) {
    const here = await must(await getSupabase().from("tt_cells").select("*").eq("id", already).maybeSingle());
    if (here) {
      const ctx = await cellContext(already);
      if (ctx.covered.includes(classId)) return; // 이미 이 반에 앉아 있음(같은 요청을 다시 보내도 결과가 같게)
    }
    throw new HttpError(409, `이 학생은 ${cls.days} 시간표의 다른 칸에 이미 앉아 있어요. 시간표에서 옮겨 주세요.`);
  }
  const ctx = await firstCellFor(cls, rowId);
  await seat(studentId, ctx, "");
  await syncDays([studentId]);
}

// 반에서 학생을 뺍니다(합친 칸에 앉아 있으면 그 칸 전체에서).
export async function unplaceFromClass(studentId: number, classId: number) {
  const db = getSupabase();
  const mine = await must(await db.from("enrollments").select("cell_id").match({ student_id: studentId, class_id: classId }).maybeSingle());
  const removed = mine?.cell_id != null
    ? await db.from("enrollments").delete().eq("student_id", studentId).eq("cell_id", mine.cell_id)
    : await db.from("enrollments").delete().eq("student_id", studentId).eq("class_id", classId);
  if (removed.error) throwDatabaseError(removed.error);
  await syncDays([studentId]);
}

// ── 고치기 ───────────────────────────────────────────

export async function addStudentToCell(rawCellId: string, value: unknown) {
  const input = objectBody(value);
  const studentId = typeof input.studentId === "number" && Number.isSafeInteger(input.studentId) && input.studentId > 0
    ? input.studentId
    : (() => { throw new HttpError(400, "'studentId'가 올바르지 않습니다."); })();
  const tag = tagField(input.tag);
  const ctx = await cellContext(numericId(rawCellId));
  if (ctx.cell.same) throw new HttpError(409, "〃(위와 같음) 칸입니다. '직접 채우기'를 먼저 눌러 주세요.");
  const student = await must(await getSupabase().from("students").select("id,name,is_active").eq("id", studentId).maybeSingle());
  if (!student) throw new HttpError(404, "학생을 찾을 수 없습니다.");
  if (!student.is_active) throw new HttpError(409, "퇴원한 학생은 시간표에 넣을 수 없어요.");
  const there = await seatIn(studentId, ctx.row.days);
  if (there !== null) {
    if (there === ctx.cell.id) return; // 이미 이 칸에 있음
    throw new HttpError(409, `${student.name} 학생은 ${ctx.row.days} 시간표에 이미 있어요. 이름을 눌러서 옮기세요.`);
  }
  await captureBaseline();
  await seat(studentId, ctx, tag);
  await syncDays([studentId]);
}

export async function removeStudentFromCell(rawCellId: string, rawStudentId: string) {
  const cellId = numericId(rawCellId), studentId = numericId(rawStudentId);
  await cellContext(cellId);
  await captureBaseline();
  const removed = await getSupabase().from("enrollments").delete().eq("student_id", studentId).eq("cell_id", cellId);
  if (removed.error) throwDatabaseError(removed.error);
  await syncDays([studentId]);
}

// 반 설정: 다른 칸으로 옮기기 · 요일 한정 · 시작 시각 (한 번에 저장)
export async function updateSeat(rawCellId: string, rawStudentId: string, value: unknown) {
  const input = objectBody(value);
  const cellId = numericId(rawCellId), studentId = numericId(rawStudentId);
  const from = await cellContext(cellId);
  const mine = await must(await getSupabase().from("enrollments").select("tag").eq("student_id", studentId).eq("cell_id", cellId).limit(1));
  if (!mine?.length) throw new HttpError(404, "이 칸에 그 학생이 없습니다.");
  const tag = input.tag === undefined ? mine[0]!.tag : tagField(input.tag);
  const toId = input.toCellId === undefined || input.toCellId === null ? cellId
    : typeof input.toCellId === "number" && Number.isSafeInteger(input.toCellId) && input.toCellId > 0 ? input.toCellId
    : (() => { throw new HttpError(400, "'toCellId'가 올바르지 않습니다."); })();
  await captureBaseline();
  const db = getSupabase();
  if (toId === cellId) {
    const done = await db.from("enrollments").update({ tag }).eq("student_id", studentId).eq("cell_id", cellId);
    if (done.error) throwDatabaseError(done.error);
    await syncDays([studentId]);
    return;
  }
  const to = await cellContext(toId);
  if (to.cell.same) throw new HttpError(409, "〃(위와 같음) 칸으로는 옮길 수 없어요.");
  if (to.row.days !== from.row.days) {
    const there = await seatIn(studentId, to.row.days);
    if (there !== null) {
      const who = await must(await db.from("students").select("name").eq("id", studentId).maybeSingle());
      throw new HttpError(409, `${who?.name ?? "이 학생"} 학생은 ${to.row.days} 시간표에 이미 있어요.`);
    }
  }
  const out = await db.from("enrollments").delete().eq("student_id", studentId).eq("cell_id", cellId);
  if (out.error) throwDatabaseError(out.error);
  await seat(studentId, to, tag);
  await syncDays([studentId]);
}

// 〃 칸을 비우고 직접 채울 수 있게 합니다.
export async function fillCell(rawCellId: string) {
  const ctx = await cellContext(numericId(rawCellId));
  await captureBaseline();
  const done = await getSupabase().from("tt_cells").update({ same: false }).eq("id", ctx.cell.id);
  if (done.error) throwDatabaseError(done.error);
}

export async function createRow(value: unknown) {
  const input = objectBody(value);
  const days = textField(input.days, "days", true, 20);
  const label = textField(input.label, "label", false, 20);
  const cols = await columnsOf(days);
  if (!cols.length) throw new HttpError(404, "그 요일 묶음의 시간표가 없습니다.");
  await captureBaseline();
  const last = await must(await getSupabase().from("tt_rows").select("position").match({ days }).order("position", { ascending: false }).limit(1));
  const row = await insertRowWithCells(days, (last?.[0]?.position ?? -1) + 1, label, cols);
  return { id: row.id, label: row.label, position: row.position };
}

export async function updateRow(rawId: string, value: unknown) {
  const input = objectBody(value);
  const id = numericId(rawId);
  if (input.label === undefined) throw new HttpError(400, "수정할 값을 입력하세요.");
  const label = textField(input.label, "label", false, 20);
  await captureBaseline();
  const row = await must(await getSupabase().from("tt_rows").update({ label }).eq("id", id).select("*").maybeSingle());
  if (!row) throw new HttpError(404, "시간표 줄을 찾을 수 없습니다.");
  return { id: row.id, label: row.label, position: row.position };
}

export async function deleteRow(rawId: string) {
  const id = numericId(rawId);
  const db = getSupabase();
  const row = await must(await db.from("tt_rows").select("id").eq("id", id).maybeSingle());
  if (!row) throw new HttpError(404, "시간표 줄을 찾을 수 없습니다.");
  const cells = (await must(await db.from("tt_cells").select("id").eq("row_id", id))) ?? [];
  if (cells.length) {
    const used = await must(await db.from("enrollments").select("student_id").in("cell_id", cells.map((c) => c.id)).limit(1));
    if (used?.length) throw new HttpError(409, "학생이 있는 줄은 지울 수 없어요. 학생을 먼저 옮기거나 빼 주세요.");
  }
  await captureBaseline();
  const done = await db.from("tt_rows").delete().eq("id", id);
  if (done.error) throwDatabaseError(done.error);
}

// 세로 칸(반)의 담당 선생님·교실 고치기
export async function updateColumn(rawClassId: string, value: unknown) {
  const input = objectBody(value);
  const classId = numericId(rawClassId);
  const fields: { room?: string } = {};
  if (input.room !== undefined) fields.room = textField(input.room, "room", false, 40);
  const teacherIds = input.teacherIds === undefined ? null : idList(input.teacherIds, "teacherIds");
  if (!Object.keys(fields).length && teacherIds === null) throw new HttpError(400, "수정할 값을 입력하세요.");
  const db = getSupabase();
  const cls = await must(await db.from("classes").select("*").eq("id", classId).maybeSingle());
  if (!cls || !cls.days) throw new HttpError(404, "시간표의 반을 찾을 수 없습니다.");
  if (teacherIds?.length) {
    const found = await must(await db.from("teachers").select("id").in("id", teacherIds));
    if ((found?.length ?? 0) !== teacherIds.length) throw new HttpError(400, "없는 선생님이 들어 있어요.");
  }
  await captureBaseline();
  let row: ClassRow = cls;
  if (Object.keys(fields).length) {
    const done = await must(await db.from("classes").update(fields).eq("id", classId).select("*").single());
    row = done!;
  }
  if (teacherIds !== null) await setTeachers(classId, teacherIds);
  return (await withTeachers([row]))[0];
}

// 기본 시간표로 되돌리기: 처음 고치기 직전의 모습으로 줄·칸·학생 자리·선생님·교실을 모두 되돌립니다.
export async function resetTimetable() {
  const db = getSupabase();
  const saved = await must(await db.from("timetable_baseline").select("data").eq("id", 1).maybeSingle());
  if (!saved) throw new HttpError(409, "되돌릴 기본 시간표가 없어요. 아직 고친 곳이 없습니다.");
  const base = saved.data as BaselineData;
  const existing = new Set(((await must(await db.from("classes").select("id"))) ?? []).map((c) => c.id));
  const baseStudents = [...new Set(base.rows.flatMap((r) => r.cells.flatMap((c) => c.students.map((s) => s.studentId))))];
  // 1) 담당·교실
  for (const c of base.classes) {
    if (!existing.has(c.id)) continue;
    const done = await db.from("classes").update({ room: c.room }).eq("id", c.id);
    if (done.error) throwDatabaseError(done.error);
    const teachers = c.teacherIds.length
      ? ((await must(await db.from("teachers").select("id").in("id", c.teacherIds))) ?? []).map((t) => t.id)
      : [];
    await setTeachers(c.id, teachers);
  }
  // 2) 기본 시간표에 있던 학생의 현재 자리를 지우고 줄을 모두 새로 만듭니다.
  if (baseStudents.length) {
    const placed = ((await must(await db.from("enrollments").select("student_id,class_id,cell_id").in("student_id", baseStudents))) ?? []).filter((e) => e.cell_id !== null);
    for (const e of placed) {
      const gone = await db.from("enrollments").delete().eq("student_id", e.student_id).eq("class_id", e.class_id);
      if (gone.error) throwDatabaseError(gone.error);
    }
  }
  const wipe = await db.from("tt_rows").delete().neq("id", -1);
  if (wipe.error) throwDatabaseError(wipe.error);
  // 3) 다시 만들기
  const students = baseStudents.length ? ((await must(await db.from("students").select("id,is_active").in("id", baseStudents))) ?? []) : [];
  const active = new Set(students.filter((s) => s.is_active).map((s) => s.id));
  for (const r of base.rows) {
    const row = await must(await db.from("tt_rows").insert({ days: r.days, position: r.position, label: r.label }).select("*").single());
    for (const c of r.cells) {
      if (!existing.has(c.classId)) continue;
      const cell = await must(await db.from("tt_cells").insert({ row_id: row!.id, class_id: c.classId, span: c.span, same: c.same }).select("*").single());
      const ctx = await cellContext(cell!.id);
      for (const s of c.students) if (active.has(s.studentId)) await seat(s.studentId, ctx, s.tag);
    }
  }
  // 4) 기본 시간표에 없던(그 뒤에 등록한) 재원생은 자기 반의 첫 칸에 앉힙니다.
  const loose = ((await must(await db.from("enrollments").select("student_id,class_id,cell_id"))) ?? []).filter((e) => e.cell_id === null);
  const looseStudents = loose.length ? ((await must(await db.from("students").select("id,is_active").in("id", [...new Set(loose.map((e) => e.student_id))]))) ?? []) : [];
  const live = new Set(looseStudents.filter((s) => s.is_active).map((s) => s.id));
  for (const e of loose) if (live.has(e.student_id)) await placeInClass(e.student_id, e.class_id).catch((err) => { if (!(err instanceof HttpError)) throw err; });
  await syncDays([...baseStudents]);
  const gone = await db.from("timetable_baseline").delete().eq("id", 1);
  if (gone.error) throwDatabaseError(gone.error);
}
