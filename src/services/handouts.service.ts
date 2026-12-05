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

// ── 반별 일반 교재 ──
export async function listClassBooks(actor: AppUser, rawClassId: string) {
  const classId = numericId(rawClassId);
  await assertClassVisible(actor, classId);
  return classBooks(classId);
}
async function classBooks(classId: number) {
  const db = getSupabase();
  const links = await db.from("class_books").select("book_id,position").eq("class_id", classId).order("position");
  if (links.error) throwDatabaseError(links.error);
  const ids = (links.data ?? []).map((l) => l.book_id);
  if (!ids.length) return [];
  const books = await db.from("books").select("id,name,series,type,kind,source,publisher").in("id", ids);
  if (books.error) throwDatabaseError(books.error);
  const byId = new Map((books.data ?? []).map((b) => [b.id, b]));
  return (links.data ?? []).flatMap((l, index) => {
    const book = byId.get(l.book_id);
    return book ? [{ ...bookBrief(book), position: index }] : [];
  });
}

export async function addClassBook(actor: AppUser, rawClassId: string, value: unknown) {
  const classId = numericId(rawClassId);
  await assertClassVisible(actor, classId);
  const input = objectBody(value);
  const book = await resolveBook(input, { memo: "반 교재에서 추가" });
  const db = getSupabase();
  const current = await db.from("class_books").select("book_id").eq("class_id", classId);
  if (current.error) throwDatabaseError(current.error);
  if ((current.data ?? []).some((l) => l.book_id === book.id))
    throw new HttpError(409, "이미 이 반에 있는 교재입니다.");
  const added = await db
    .from("class_books")
    .insert({ class_id: classId, book_id: book.id, position: (current.data ?? []).length });
  if (added.error) throwDatabaseError(added.error);
  return classBooks(classId);
}

export async function removeClassBook(actor: AppUser, rawClassId: string, rawBookId: string) {
  const classId = numericId(rawClassId);
  const bookId = numericId(rawBookId);
  await assertClassVisible(actor, classId);
  const db = getSupabase();
  const removed = await db.from("class_books").delete().eq("class_id", classId).eq("book_id", bookId);
  if (removed.error) throwDatabaseError(removed.error);
  // 이 반에서 뺀 교재의 일반 배부 기록은 이 반 학생들 것만 지웁니다(다른 반에서 같은 교재를 쓸 수 있습니다).
  const members = await db.from("enrollments").select("student_id").eq("class_id", classId);
  if (members.error) throwDatabaseError(members.error);
  const memberIds = (members.data ?? []).map((m) => m.student_id);
  const others = await db.from("class_books").select("class_id").eq("book_id", bookId);
  if (others.error) throwDatabaseError(others.error);
  if (memberIds.length && !(others.data ?? []).length) {
    const cleared = await db
      .from("handouts")
      .delete()
      .eq("book_id", bookId)
      .eq("context", "regular")
      .in("student_id", memberIds);
    if (cleared.error) throwDatabaseError(cleared.error);
  }
  return classBooks(classId);
}

// 이 반에서 나눠 주는 교재 × 학생별 받음 표시
export async function classHandouts(actor: AppUser, rawClassId: string) {
  const classId = numericId(rawClassId);
  await assertClassVisible(actor, classId);
  const db = getSupabase();
  const books = await classBooks(classId);
  const members = await db.from("enrollments").select("student_id").eq("class_id", classId);
  if (members.error) throwDatabaseError(members.error);
  const memberIds = (members.data ?? []).map((m) => m.student_id);
  if (!memberIds.length) return { books, students: [], checks: [] };
  const students = await db.from("students").select("id,name,school,grade,level").in("id", memberIds).eq("is_active", true).order("name");
  if (students.error) throwDatabaseError(students.error);
  const checks = books.length
    ? await db
        .from("handouts")
        .select("student_id,book_id,done")
        .eq("context", "regular")
        .in("book_id", books.map((b) => b.id))
        .in("student_id", memberIds)
    : { data: [], error: null };
  if (checks.error) throwDatabaseError(checks.error);
  return {
    books,
    students: students.data ?? [],
    checks: (checks.data ?? []).filter((c) => c.done).map((c) => ({ studentId: c.student_id, bookId: c.book_id })),
  };
}

// 한 학생(또는 전원)의 받음 표시를 바꿉니다. studentIds는 그 반 학생이어야 하고, 교재는 그 반 교재여야 합니다.
export async function setClassHandout(actor: AppUser, rawClassId: string, value: unknown) {
  const classId = numericId(rawClassId);
  await assertClassVisible(actor, classId);
  const input = objectBody(value);
  const bookId = typeof input.bookId === "number" && Number.isSafeInteger(input.bookId) && input.bookId > 0
    ? input.bookId
    : (() => { throw new HttpError(400, "'bookId'가 올바르지 않습니다."); })();
  const studentIds = idList(input.studentIds, "studentIds", 200);
  if (!studentIds.length) throw new HttpError(400, "학생을 한 명 이상 고르세요.");
  const done = booleanField(input.done, "done");
  const db = getSupabase();
  const link = await db.from("class_books").select("book_id").eq("class_id", classId).eq("book_id", bookId).maybeSingle();
  if (link.error) throwDatabaseError(link.error);
  if (!link.data) throw new HttpError(400, "이 반에서 나눠 주는 교재가 아닙니다.");
  const members = await db.from("enrollments").select("student_id").eq("class_id", classId).in("student_id", studentIds);
  if (members.error) throwDatabaseError(members.error);
  if ((members.data ?? []).length !== studentIds.length)
    throw new HttpError(400, "이 반 학생이 아닌 사람이 있습니다.");
  const stamp = done ? new Date().toISOString() : null;
  const saved = await db.from("handouts").upsert(
    studentIds.map((student_id) => ({
      student_id,
      book_id: bookId,
      context: "regular" as const,
      term_key: "",
      category: "",
      done,
      done_at: stamp,
    })),
    { onConflict: "student_id,book_id,context,term_key" },
  );
  if (saved.error) throwDatabaseError(saved.error);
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

// 학생 한 명이 받는 교재 전부(학생 팝업): 앉은 반의 일반 교재 + 내신 명단
export async function studentMaterials(actor: AppUser, rawId: string) {
  const studentId = numericId(rawId);
  await loadStudent(actor, studentId);
  const db = getSupabase();
  const enrolls = await db.from("enrollments").select("class_id").eq("student_id", studentId);
  if (enrolls.error) throwDatabaseError(enrolls.error);
  const classIds = (enrolls.data ?? []).map((e) => e.class_id);
  const visible = await visibleClassIds(actor);
  const shown = visible === null ? classIds : classIds.filter((id) => visible.includes(id));
  const regular: { classId: number; className: string; books: { id: number; name: string; done: boolean }[] }[] = [];
  if (shown.length) {
    const classes = await db.from("classes").select("id,name").in("id", shown);
    if (classes.error) throwDatabaseError(classes.error);
    const done = await db.from("handouts").select("book_id,done").eq("student_id", studentId).eq("context", "regular");
    if (done.error) throwDatabaseError(done.error);
    const doneSet = new Set((done.data ?? []).filter((d) => d.done).map((d) => d.book_id));
    for (const c of classes.data ?? []) {
      const books = await classBooks(c.id);
      if (books.length)
        regular.push({ classId: c.id, className: c.name, books: books.map((b) => ({ id: b.id, name: b.series || b.name, done: doneSet.has(b.id) })) });
    }
  }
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
