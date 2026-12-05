import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { AppUser } from "../types/auth.types";
import type { ClassInsert, ClassRow } from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  daysField,
  idList,
  intField,
  numericId,
  objectBody,
  textField,
  timeField,
} from "../utils/input";
import { visibleClassIds } from "./access";
import { placeInClass, unplaceFromClass } from "./timetable.service";

export type ClassTeacher = { id: number; name: string; title: string };
export function classResponse(row: ClassRow, teachers: ClassTeacher[] = [], mine = false, studentCount = 0) {
  return {
    id: row.id,
    name: row.name,
    days: row.days,
    startTime: row.start_time,
    room: row.room,
    teachers,
    mine, // 내가(로그인한 계정이) 맡은 반인지
    studentCount, // 재원 중인 학생 수
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// 반마다 담당 선생님(여러 명 가능)을 붙여서 돌려줍니다.
export async function withTeachers(rows: ClassRow[], actorId?: string) {
  if (!rows.length) return [];
  const db = getSupabase();
  const links = await db
    .from("class_teachers")
    .select("class_id,teacher_id")
    .in("class_id", rows.map((row) => row.id));
  if (links.error) throwDatabaseError(links.error);
  const teacherIds = [...new Set((links.data ?? []).map((row) => row.teacher_id))];
  const byId = new Map<number, ClassTeacher>();
  const myTeacherIds = new Set<number>();
  if (teacherIds.length) {
    const found = await db.from("teachers").select("id,name,title,profile_id").in("id", teacherIds);
    if (found.error) throwDatabaseError(found.error);
    (found.data ?? []).forEach((t) => {
      byId.set(t.id, { id: t.id, name: t.name, title: t.title });
      if (actorId && t.profile_id === actorId) myTeacherIds.add(t.id);
    });
  }
  return rows.map((row) => {
    const mine = (links.data ?? []).filter((link) => link.class_id === row.id);
    return classResponse(
      row,
      mine.flatMap((link) => byId.get(link.teacher_id) ?? []).sort((a, b) => a.id - b.id),
      mine.some((link) => myTeacherIds.has(link.teacher_id)),
    );
  });
}

// 원장·실장은 전체 반, 선생은 본인이 담당하는 반만 봅니다.
export async function listClasses(actor: AppUser) {
  const ids = await visibleClassIds(actor);
  if (ids !== null && !ids.length) return [];
  let request = getSupabase().from("classes").select("*").order("days").order("position").order("id");
  if (ids !== null) request = request.in("id", ids);
  const { data, error } = await request;
  if (error) throwDatabaseError(error);
  const list = await withTeachers(data ?? [], actor.id);
  return withCounts(list);
}

// 반마다 재원 중인 학생 수를 붙입니다(퇴원생은 세지 않습니다).
async function withCounts<T extends { id: number }>(list: T[]) {
  if (!list.length) return list.map((c) => ({ ...c, studentCount: 0 }));
  const db = getSupabase();
  const links = await db.from("enrollments").select("class_id,student_id").in("class_id", list.map((c) => c.id));
  if (links.error) throwDatabaseError(links.error);
  const studentIds = [...new Set((links.data ?? []).map((l) => l.student_id))];
  const active = new Set<number>();
  if (studentIds.length) {
    const found = await db.from("students").select("id").in("id", studentIds).eq("is_active", true);
    if (found.error) throwDatabaseError(found.error);
    (found.data ?? []).forEach((r) => active.add(r.id));
  }
  return list.map((c) => ({
    ...c,
    studentCount: (links.data ?? []).filter((l) => l.class_id === c.id && active.has(l.student_id)).length,
  }));
}

type ClassFields = { name?: string; days?: string; start_time?: string; room?: string; position?: number };
function classFields(input: Record<string, unknown>, partial: boolean) {
  const fields: ClassFields = {};
  // 이름을 안 보내면 만들 때 요일·교실로 자동으로 짓습니다.
  if (input.name !== undefined) fields.name = textField(input.name, "name", true, 80);
  else if (!partial && input.days === undefined) throw new HttpError(400, "'name' is required");
  if (input.position !== undefined) fields.position = intField(input.position, "position", 0, 99);
  if (input.days !== undefined) fields.days = daysField(input.days);
  if (input.startTime !== undefined) fields.start_time = timeField(input.startTime);
  if (input.room !== undefined) fields.room = textField(input.room, "room", false, 40);
  return fields;
}

export async function setTeachers(classId: number, teacherIds: number[]) {
  const db = getSupabase();
  const removed = await db.from("class_teachers").delete().eq("class_id", classId);
  if (removed.error) throwDatabaseError(removed.error);
  if (!teacherIds.length) return;
  const added = await db
    .from("class_teachers")
    .insert(teacherIds.map((teacher_id) => ({ class_id: classId, teacher_id })));
  if (added.error) throwDatabaseError(added.error);
}

// 같은 요일 묶음의 맨 오른쪽에 새 세로 칸을 만들고, 이미 있는 시간 줄마다 빈 칸을 하나씩 붙입니다.
export async function createClass(value: unknown) {
  const input = objectBody(value);
  const fields = classFields(input, false) as ClassInsert;
  const teacherIds = input.teacherIds === undefined ? [] : idList(input.teacherIds, "teacherIds");
  const db = getSupabase();
  const siblings = fields.days
    ? await db.from("classes").select("position").match({ days: fields.days })
    : { data: [] as { position: number }[], error: null };
  if (siblings.error) throwDatabaseError(siblings.error);
  const count = (siblings.data ?? []).length;
  if (fields.position === undefined && fields.days)
    fields.position = Math.max(-1, ...(siblings.data ?? []).map((c) => c.position)) + 1;
  if (!fields.name) fields.name = `${fields.days} ${fields.room || "반"} ${count + 1}`.slice(0, 80);
  const { data, error } = await db.from("classes").insert(fields).select("*").single();
  if (error) throwDatabaseError(error);
  if (teacherIds.length) await setTeachers(data!.id, teacherIds);
  if (data!.days) {
    const rows = await db.from("tt_rows").select("id").match({ days: data!.days });
    if (rows.error) throwDatabaseError(rows.error);
    if (rows.data?.length) {
      const made = await db.from("tt_cells").insert(rows.data.map((r) => ({ row_id: r.id, class_id: data!.id })));
      if (made.error) throwDatabaseError(made.error);
    }
  }
  return (await withTeachers([data!]))[0];
}

export async function updateClass(rawId: string, value: unknown) {
  const id = numericId(rawId);
  const input = objectBody(value);
  const fields = classFields(input, true);
  const teacherIds = input.teacherIds === undefined ? null : idList(input.teacherIds, "teacherIds");
  if (!Object.keys(fields).length && teacherIds === null)
    throw new HttpError(400, "수정할 값을 입력하세요.");
  const db = getSupabase();
  if (fields.days !== undefined) {
    // 시간표 칸이 걸려 있는 반은 요일 묶음을 바꿀 수 없습니다(칸과 학생 자리가 엉키지 않도록).
    const cells = await db.from("tt_cells").select("id").eq("class_id", id).limit(1);
    if (cells.error) throwDatabaseError(cells.error);
    const now = await db.from("classes").select("days").eq("id", id).maybeSingle();
    if (now.error) throwDatabaseError(now.error);
    if (cells.data?.length && now.data && now.data.days !== fields.days)
      throw new HttpError(409, "시간표에 올라간 반은 요일 묶음을 바꿀 수 없어요.");
  }
  let row: ClassRow | null;
  if (Object.keys(fields).length) {
    const { data, error } = await db
      .from("classes")
      .update(fields)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    if (error) throwDatabaseError(error);
    row = data;
  } else {
    const { data, error } = await db.from("classes").select("*").eq("id", id).maybeSingle();
    if (error) throwDatabaseError(error);
    row = data;
  }
  if (!row) throw new HttpError(404, "반을 찾을 수 없습니다.");
  if (teacherIds !== null) await setTeachers(id, teacherIds);
  return (await withTeachers([row]))[0];
}

// 같은 요청을 여러 번 보내도(버튼 재클릭·재시도) 결과가 같도록 중복은 무시합니다.
// 시간표에 올라간 반이면 그 반의 첫 칸에 앉힙니다(칸을 직접 고르려면 시간표 API를 씁니다).
export async function assignStudent(rawClassId: string, rawStudentId: string) {
  await placeInClass(numericId(rawStudentId), numericId(rawClassId));
}

export async function unassignStudent(rawClassId: string, rawStudentId: string) {
  await unplaceFromClass(numericId(rawStudentId), numericId(rawClassId));
}
