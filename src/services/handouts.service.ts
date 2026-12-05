import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { AppUser } from "../types/auth.types";
import type { BookRow, HandoutRow, StudentRow } from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  booleanField,
  choiceField,
  idList,
  numericId,
  objectBody,
  queryText,
  textField,
} from "../utils/input";
import { visibleClassIds, visibleStudentIds } from "./access";

// 내신 시험범위·배부 교재의 구분(고등은 교과서·모의고사·부교재를 함께 내는 학교가 있습니다)
export const RANGE_KINDS = ["교과서", "모의고사", "부교재"] as const;
const TERM_KEY = /^\d{4}-[12]-(중간|기말)$/;
export function termKeyField(value: unknown, field = "term"): string {
  const text = textField(value, field, true, 20);
  if (!TERM_KEY.test(text))
    throw new HttpError(400, `'${field}'은(는) "2026-2-기말"처럼 학년도-학기-시험 종류여야 합니다.`);
  return text;
}
const semesterOf = (termKey: string) => Number(termKey.split("-")[1]);
// 학년도 → 학기 → 중간 → 기말 순서(큰 값이 최근)
const termOrder = (key: string) => {
  const [year = "0", semester = "0", kind = ""] = key.split("-");
  return Number(year) * 10 + Number(semester) * 2 + (kind === "기말" ? 1 : 0);
};

const bookBrief = (b: Pick<BookRow, "id" | "name" | "series" | "type" | "kind" | "source" | "publisher">) => ({
  id: b.id,
  name: b.name,
  series: b.series,
  type: b.type,
  kind: b.kind,
  source: b.source,
  publisher: b.publisher,
});

// ── 공통 확인 ──
async function assertClassVisible(actor: AppUser, classId: number) {
  const ids = await visibleClassIds(actor);
  if (ids !== null && !ids.includes(classId)) throw new HttpError(404, "반을 찾을 수 없습니다.");
  const found = await getSupabase().from("classes").select("id").eq("id", classId).maybeSingle();
  if (found.error) throwDatabaseError(found.error);
  if (!found.data) throw new HttpError(404, "반을 찾을 수 없습니다.");
}
async function loadStudent(actor: AppUser, studentId: number): Promise<StudentRow> {
  const ids = await visibleStudentIds(actor);
  if (ids !== null && !ids.includes(studentId)) throw new HttpError(404, "학생을 찾을 수 없습니다.");
  const { data, error } = await getSupabase().from("students").select("*").eq("id", studentId).maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "학생을 찾을 수 없습니다.");
  return data;
}

// bookId가 있으면 그 교재를, bookName이면 이름으로 찾습니다.
// 내신 명단에는 "내신콘서트"처럼 시리즈 이름만 적히므로, 시리즈 + 학생 학년 + 시험 학기로 통합본을 찾아 줍니다.
// 목록에 없는 이름이면 교재를 새로 등록합니다(메모에 출처를 남깁니다).
async function resolveBook(
  input: Record<string, unknown>,
  hint: { grade?: string; termKey?: string; type?: string; memo?: string } = {},
): Promise<BookRow> {
  const db = getSupabase();
  if (input.bookId !== undefined) {
    const id = typeof input.bookId === "number" && Number.isSafeInteger(input.bookId) && input.bookId > 0
      ? input.bookId
      : (() => { throw new HttpError(400, "'bookId'가 올바르지 않습니다."); })();
    const { data, error } = await db.from("books").select("*").eq("id", id).maybeSingle();
    if (error) throwDatabaseError(error);
    if (!data) throw new HttpError(400, "교재를 찾을 수 없습니다.");
    return data;
  }
  const name = textField(input.bookName, "bookName", true, 120);
  const exact = await db.from("books").select("*").eq("name", name).maybeSingle();
  if (exact.error) throwDatabaseError(exact.error);
  if (exact.data) {
    if (!exact.data.is_active) {
      const revived = await db.from("books").update({ is_active: true }).eq("id", exact.data.id).select("*").single();
      if (revived.error) throwDatabaseError(revived.error);
      return revived.data!;
    }
    return exact.data;
  }
  const g = hint.grade?.match(/^(중|고)([1-3])$/);
  if (g && hint.termKey) {
    const series = await db
      .from("books")
      .select("*")
      .eq("series", name)
      .eq("level", g[1] === "중" ? "중등" : "고등")
      .eq("grade", Number(g[2]))
      .eq("term", semesterOf(hint.termKey) as 1 | 2)
      .eq("is_active", true)
      .limit(1);
    if (series.error) throwDatabaseError(series.error);
    if (series.data?.length) return series.data[0];
  }
  const created = await db
    .from("books")
    .insert({
      name,
      // 학년을 알 수 있는 내신 명단에서는 사이트교재로, 반 교재처럼 학년이 없으면 정규발행교재로 등록합니다.
      kind: g ? "사이트교재" : "정규발행교재",
      type: hint.type ?? "",
      level: g ? (g[1] === "중" ? "중등" : "고등") : "",
      grade: g ? Number(g[2]) : null,
      memo: hint.memo ?? "내신 명단에서 추가",
    })
    .select("*")
    .single();
  if (created.error) throwDatabaseError(created.error);
  return created.data!;
}

// ── 일반 교재 배부(학생 개인별) ──
// 일반 기간에는 정규발행교재를 중심으로, 학생마다 받을 교재를 정하고 받았는지 체크합니다. handouts의 행이 있으면 "배부 대상",
// done이 true면 "받음"입니다. 선생은 맡은 반 학생만 보고 고칠 수 있고, 재원 중인 학생만 다룹니다.
async function activeVisible(actor: AppUser, studentIds: number[]) {
  const visible = await visibleStudentIds(actor);
  if (visible !== null && studentIds.some((id) => !visible.includes(id)))
    throw new HttpError(404, "학생을 찾을 수 없습니다.");
  const found = await getSupabase().from("students").select("id").eq("is_active", true).in("id", studentIds);
  if (found.error) throwDatabaseError(found.error);
  if ((found.data ?? []).length !== studentIds.length) throw new HttpError(404, "학생을 찾을 수 없습니다.");
}
function studentIdsOf(input: Record<string, unknown>) {
  const ids = idList(input.studentIds, "studentIds", 300);
  if (!ids.length) throw new HttpError(400, "학생을 한 명 이상 고르세요.");
  return ids;
}
function bookIdOf(input: Record<string, unknown>) {
  return typeof input.bookId === "number" && Number.isSafeInteger(input.bookId) && input.bookId > 0
    ? input.bookId
    : (() => { throw new HttpError(400, "'bookId'가 올바르지 않습니다."); })();
}

// 보이는 재원생 전체 + 학생별로 받을 일반 교재와 받음 표시
export async function listRegular(actor: AppUser) {
  const db = getSupabase();
  const visible = await visibleStudentIds(actor);
  if (visible !== null && !visible.length) return { students: [], books: [], items: [] };
  let query = db.from("students").select("id,name,school,grade,level").eq("is_active", true).order("name");
  if (visible !== null) query = query.in("id", visible);
  const students = await query;
  if (students.error) throwDatabaseError(students.error);
  const ids = (students.data ?? []).map((s) => s.id);
  if (!ids.length) return { students: [], books: [], items: [] };
  const rows = await db.from("handouts").select("student_id,book_id,done").eq("context", "regular").in("student_id", ids);
  if (rows.error) throwDatabaseError(rows.error);
  const bookIds = [...new Set((rows.data ?? []).map((r) => r.book_id))];
  const books = bookIds.length
    ? await db.from("books").select("id,name,series,type,kind,source,publisher").in("id", bookIds)
    : { data: [], error: null };
  if (books.error) throwDatabaseError(books.error);
  return {
    students: students.data ?? [],
    books: (books.data ?? []).map(bookBrief),
    items: (rows.data ?? []).map((r) => ({ studentId: r.student_id, bookId: r.book_id, done: r.done })),
  };
}

// 고른 학생들에게 교재를 줍니다(이미 받을 교재면 받음 표시는 그대로 둡니다).
export async function assignRegular(actor: AppUser, value: unknown) {
  const input = objectBody(value);
  const studentIds = studentIdsOf(input);
  await activeVisible(actor, studentIds);
  const book = await resolveBook(input, { memo: "일반 배부에서 추가" });
  const saved = await getSupabase().from("handouts").upsert(
    studentIds.map((student_id) => ({ student_id, book_id: book.id, context: "regular" as const, term_key: "", category: "", done: false })),
    { onConflict: "student_id,book_id,context,term_key", ignoreDuplicates: true },
  );
  if (saved.error) throwDatabaseError(saved.error);
  return { book: bookBrief(book), count: studentIds.length };
}

// 받음 표시를 바꿉니다(한 명 또는 여러 명). 받을 교재로 정해 둔 학생만 바뀝니다.
export async function setRegularDone(actor: AppUser, value: unknown) {
  const input = objectBody(value);
  const studentIds = studentIdsOf(input);
  const bookId = bookIdOf(input);
  const done = booleanField(input.done, "done");
  await activeVisible(actor, studentIds);
  const updated = await getSupabase()
    .from("handouts")
    .update({ done, done_at: done ? new Date().toISOString() : null })
    .eq("context", "regular")
    .eq("book_id", bookId)
    .in("student_id", studentIds);
  if (updated.error) throwDatabaseError(updated.error);
}

export async function removeRegular(actor: AppUser, query: Record<string, unknown>) {
  const need = (v: unknown, f: string) => {
    const t = queryText(v);
    if (!t) throw new HttpError(400, `'${f}'이(가) 필요합니다.`);
    return numericId(t);
  };
  const studentId = need(query.studentId, "studentId");
  const bookId = need(query.bookId, "bookId");
  await loadStudent(actor, studentId);
  const removed = await getSupabase()
    .from("handouts")
    .delete()
    .eq("context", "regular")
    .eq("book_id", bookId)
    .eq("student_id", studentId);
  if (removed.error) throwDatabaseError(removed.error);
}

// 한 반 학생들이 받는 일반 교재(많이 받는 순): 진도 입력에서 교재를 빨리 고르는 데 씁니다.
export async function listClassBooks(actor: AppUser, rawClassId: string) {
  const classId = numericId(rawClassId);
  await assertClassVisible(actor, classId);
  const db = getSupabase();
  const members = await db.from("enrollments").select("student_id").eq("class_id", classId);
  if (members.error) throwDatabaseError(members.error);
  const memberIds = (members.data ?? []).map((m) => m.student_id);
  if (!memberIds.length) return [];
  const rows = await db.from("handouts").select("student_id,book_id").eq("context", "regular").in("student_id", memberIds);
  if (rows.error) throwDatabaseError(rows.error);
  const count = new Map<number, number>();
  for (const r of rows.data ?? []) count.set(r.book_id, (count.get(r.book_id) ?? 0) + 1);
  if (!count.size) return [];
  const books = await db.from("books").select("id,name,series,type,kind,source,publisher").in("id", [...count.keys()]);
  if (books.error) throwDatabaseError(books.error);
  return (books.data ?? [])
    .sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0) || a.name.localeCompare(b.name, "ko"))
    .map((b, position) => ({ ...bookBrief(b), position }));
}

// ── 내신 명단 ──
export async function listExam(actor: AppUser, query: { term?: unknown }) {
  const db = getSupabase();
  const ids = await visibleStudentIds(actor);
  const termList = await db.from("handouts").select("term_key").eq("context", "exam").neq("term_key", "");
  if (termList.error) throwDatabaseError(termList.error);
  const terms = [...new Set((termList.data ?? []).map((r) => r.term_key))].sort((a, b) => termOrder(b) - termOrder(a));
  const term = queryText(query.term) ? termKeyField(query.term) : terms[0] ?? null;
  if (!term || (ids !== null && !ids.length)) return { term, terms, rows: [] };
  let request = db
    .from("handouts")
    .select("student_id,book_id,category,range_kind,done,term_key")
    .eq("context", "exam")
    .eq("term_key", term);
  if (ids !== null) request = request.in("student_id", ids);
  const rows = await request;
  if (rows.error) throwDatabaseError(rows.error);
  const data = rows.data ?? [];
  const studentIds = [...new Set(data.map((r) => r.student_id))];
  const bookIds = [...new Set(data.map((r) => r.book_id))];
  const students = studentIds.length
    ? await db.from("students").select("id,name,school,grade,is_active,level").in("id", studentIds)
    : { data: [], error: null };
  if (students.error) throwDatabaseError(students.error);
  const books = bookIds.length
    ? await db.from("books").select("id,name,series,type,kind,source,publisher").in("id", bookIds)
    : { data: [], error: null };
  if (books.error) throwDatabaseError(books.error);
  const sById = new Map((students.data ?? []).map((s) => [s.id, s]));
  const bById = new Map((books.data ?? []).map((b) => [b.id, b]));
  return {
    term,
    terms,
    rows: data.flatMap((r) => {
      const s = sById.get(r.student_id);
      const b = bById.get(r.book_id);
      if (!s || !b) return [];
      return [{
        studentId: s.id,
        name: s.name,
        school: s.school,
        grade: s.grade,
        isActive: s.is_active,
        level: s.level,
        category: r.category,
        rangeKind: r.range_kind,
        done: r.done,
        book: bookBrief(b),
        // 내신 명단 칸에 적는 이름: 통합본이면 시리즈 이름("내신콘서트"), 아니면 교재 이름
        label: b.series || b.name,
      }];
    }),
  };
}

export async function addExamBook(actor: AppUser, value: unknown) {
  const input = objectBody(value);
  const studentId = typeof input.studentId === "number" && Number.isSafeInteger(input.studentId) && input.studentId > 0
    ? input.studentId
    : (() => { throw new HttpError(400, "'studentId'가 올바르지 않습니다."); })();
  const term = termKeyField(input.term);
  const category = textField(input.category, "category", true, 40);
  const rangeKind = input.rangeKind === undefined ? "교과서" : choiceField(input.rangeKind, "rangeKind", RANGE_KINDS);
  const student = await loadStudent(actor, studentId);
  const book = await resolveBook(input, { grade: student.grade, termKey: term, type: category });
  const dup = await getSupabase()
    .from("handouts")
    .select("book_id")
    .eq("student_id", studentId)
    .eq("book_id", book.id)
    .eq("context", "exam")
    .eq("term_key", term)
    .maybeSingle();
  if (dup.error) throwDatabaseError(dup.error);
  if (dup.data) throw new HttpError(409, "이미 이 학생 명단에 있는 교재입니다.");
  const saved = await getSupabase().from("handouts").insert({
    student_id: studentId,
    book_id: book.id,
    context: "exam",
    term_key: term,
    category,
    range_kind: rangeKind,
    done: false,
    done_at: null,
  });
  if (saved.error) throwDatabaseError(saved.error);
  return { studentId, term, category, rangeKind, book: bookBrief(book), label: book.series || book.name, done: false };
}

function examKeyInput(input: Record<string, unknown>) {
  const studentId = typeof input.studentId === "number" && Number.isSafeInteger(input.studentId) && input.studentId > 0
    ? input.studentId
    : (() => { throw new HttpError(400, "'studentId'가 올바르지 않습니다."); })();
  const bookId = typeof input.bookId === "number" && Number.isSafeInteger(input.bookId) && input.bookId > 0
    ? input.bookId
    : (() => { throw new HttpError(400, "'bookId'가 올바르지 않습니다."); })();
  return { studentId, bookId, term: termKeyField(input.term) };
}

export async function setExamDone(actor: AppUser, value: unknown) {
  const input = objectBody(value);
  const { studentId, bookId, term } = examKeyInput(input);
  // done(받음 표시)과 rangeKind(교과서·모의고사·부교재 구분) 중 보낸 것만 바꿉니다.
  const patch: { done?: boolean; done_at?: string | null; range_kind?: (typeof RANGE_KINDS)[number] } = {};
  if (input.done !== undefined) {
    const done = booleanField(input.done, "done");
    patch.done = done;
    patch.done_at = done ? new Date().toISOString() : null;
  }
  if (input.rangeKind !== undefined) patch.range_kind = choiceField(input.rangeKind, "rangeKind", RANGE_KINDS);
  if (!Object.keys(patch).length) throw new HttpError(400, "바꿀 값(done 또는 rangeKind)이 필요합니다.");
  await loadStudent(actor, studentId);
  const { data, error } = await getSupabase()
    .from("handouts")
    .update(patch)
    .eq("student_id", studentId)
    .eq("book_id", bookId)
    .eq("context", "exam")
    .eq("term_key", term)
    .select("student_id")
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "명단에 없는 교재입니다.");
}

export async function removeExamBook(actor: AppUser, query: Record<string, unknown>) {
  const num = (v: unknown, f: string) => {
    const t = queryText(v);
    if (!t) throw new HttpError(400, `'${f}'이(가) 필요합니다.`);
    return numericId(t);
  };
  const studentId = num(query.studentId, "studentId");
  const bookId = num(query.bookId, "bookId");
  const term = termKeyField(query.term);
  await loadStudent(actor, studentId);
  const { error } = await getSupabase()
    .from("handouts")
    .delete()
    .eq("student_id", studentId)
    .eq("book_id", bookId)
    .eq("context", "exam")
    .eq("term_key", term);
  if (error) throwDatabaseError(error);
}

// 교재별 배부 현황(내신 명단 기준): 받은 / 대상, 아직 못 받은 학생
export async function examStatus(actor: AppUser, query: { term?: unknown }) {
  const { term, terms, rows } = await listExam(actor, query);
  const byBook = new Map<number, { bookId: number; students: { studentId: number; name: string; school: string; level: string; done: boolean }[] }>();
  for (const r of rows) {
    const key = r.book.id;
    if (!byBook.has(key)) byBook.set(key, { bookId: key, students: [] });
    byBook.get(key)!.students.push({ studentId: r.studentId, name: r.name, school: r.school, level: r.level, done: r.done });
  }
  return { term, terms, books: [...byBook.values()] };
}

// 학생 한 명이 받는 교재 전부(학생 팝업): 일반 교재(학생 개인별) + 내신 명단
export async function studentMaterials(actor: AppUser, rawId: string) {
  const studentId = numericId(rawId);
  await loadStudent(actor, studentId);
  const db = getSupabase();
  const reg = await db.from("handouts").select("book_id,done").eq("student_id", studentId).eq("context", "regular");
  if (reg.error) throwDatabaseError(reg.error);
  const regIds = [...new Set((reg.data ?? []).map((r) => r.book_id))];
  const regBooks = regIds.length ? await db.from("books").select("id,name,series").in("id", regIds) : { data: [], error: null };
  if (regBooks.error) throwDatabaseError(regBooks.error);
  const regById = new Map((regBooks.data ?? []).map((b) => [b.id, b]));
  const regular = (reg.data ?? []).flatMap((r) => {
    const b = regById.get(r.book_id);
    return b ? [{ done: r.done, book: { id: b.id, name: b.series || b.name } }] : [];
  }).sort((a, b) => a.book.name.localeCompare(b.book.name, "ko"));
  const exam = await db.from("handouts").select("book_id,term_key,category,range_kind,done").eq("student_id", studentId).eq("context", "exam");
  if (exam.error) throwDatabaseError(exam.error);
  const bookIds = [...new Set((exam.data ?? []).map((e) => e.book_id))];
  const books = bookIds.length ? await db.from("books").select("id,name,series").in("id", bookIds) : { data: [], error: null };
  if (books.error) throwDatabaseError(books.error);
  const bById = new Map((books.data ?? []).map((b) => [b.id, b]));
  return {
    regular,
    exam: (exam.data ?? []).flatMap((e: Pick<HandoutRow, "book_id" | "term_key" | "category" | "range_kind" | "done">) => {
      const b = bById.get(e.book_id);
      return b ? [{ term: e.term_key, category: e.category, rangeKind: e.range_kind, done: e.done, book: { id: b.id, name: b.series || b.name } }] : [];
    }),
  };
}
