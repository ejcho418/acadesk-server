import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { ExamScheduleRow } from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  choiceField,
  dateField,
  gradeField,
  intField,
  numericId,
  objectBody,
  queryInt,
  queryText,
  textField,
} from "../utils/input";

const KINDS = ["중간", "기말"] as const;
type Kind = (typeof KINDS)[number];
const DAY = 86_400_000;

export function examResponse(row: ExamScheduleRow) {
  return {
    id: row.id,
    school: row.school,
    grade: row.grade,
    academicYear: row.academic_year,
    semester: row.semester,
    examKind: row.exam_kind,
    startDate: row.start_date,
    endDate: row.end_date,
    englishDate: row.english_date,
    rangeText: row.range_text,
    rangeMock: row.range_mock,
    rangeSub: row.range_sub,
    updatedAt: row.updated_at,
  };
}

// 시험 일정은 학년도·학기·종류별로 쌓이며, 지난 시험도 그대로 남습니다. 기본은 전체, 쿼리로 좁힐 수 있습니다.
export async function listExams(query: { year?: unknown; semester?: unknown; kind?: unknown }) {
  const year = queryInt(query.year, "year", 2020, 2100);
  const semester = queryInt(query.semester, "semester", 1, 2);
  const kind = queryText(query.kind);
  let request = getSupabase()
    .from("exam_schedules")
    .select("*")
    .order("academic_year", { ascending: false })
    .order("semester", { ascending: false })
    .order("start_date", { ascending: false })
    .order("school")
    .order("grade")
    .limit(2000);
  if (year !== undefined) request = request.eq("academic_year", year);
  if (semester !== undefined) request = request.eq("semester", semester as 1 | 2);
  if (kind !== undefined) request = request.eq("exam_kind", choiceField<Kind>(kind, "kind", KINDS));
  const { data, error } = await request;
  if (error) throwDatabaseError(error);
  return (data ?? []).map(examResponse);
}

type Values = {
  school: string; grade: string; academic_year: number; semester: 1 | 2; exam_kind: Kind;
  start_date: string; end_date: string; english_date: string | null; range_text: string; range_mock: string; range_sub: string;
};
// 시작일·끝일·영어 시험일의 관계는 DB 제약과 같은 규칙으로 먼저 확인해 알아듣기 쉬운 오류를 줍니다.
function checkDates(v: Pick<Values, "start_date" | "end_date" | "english_date">) {
  const span = (Date.parse(v.end_date) - Date.parse(v.start_date)) / DAY;
  if (span < 0) throw new HttpError(400, "시험 끝일은 시작일보다 앞설 수 없습니다.");
  if (span > 30) throw new HttpError(400, "시험 기간은 31일을 넘을 수 없습니다.");
  if (v.english_date && (v.english_date < v.start_date || v.english_date > v.end_date))
    throw new HttpError(400, "영어 시험일은 시험 기간 안에 있어야 합니다.");
}
function fields(input: Record<string, unknown>, base: Partial<Values> | null): Values {
  const has = (k: string) => input[k] !== undefined;
  const pick = <T>(key: string, own: Partial<Values>[keyof Values] | undefined, read: () => T): T =>
    (has(key) || own === undefined ? read() : (own as T));
  const values: Values = {
    school: pick("school", base?.school, () => textField(input.school, "school", true, 100)),
    grade: pick("grade", base?.grade, () => gradeField(input.grade)),
    academic_year: pick("academicYear", base?.academic_year, () => intField(input.academicYear, "academicYear", 2020, 2100)),
    semester: pick("semester", base?.semester, () => intField(input.semester, "semester", 1, 2) as 1 | 2),
    exam_kind: pick("examKind", base?.exam_kind, () => choiceField<Kind>(input.examKind, "examKind", KINDS)),
    start_date: pick("startDate", base?.start_date, () => dateField(input.startDate, "startDate")),
    end_date: pick("endDate", base?.end_date, () => dateField(input.endDate, "endDate")),
    english_date: has("englishDate")
      ? input.englishDate === null || input.englishDate === ""
        ? null
        : dateField(input.englishDate, "englishDate")
      : (base?.english_date ?? null),
    // 범위는 교과서(rangeText)·모의고사(rangeMock)·부교재(rangeSub)로 따로 적습니다.
    range_text: has("rangeText") ? textField(input.rangeText, "rangeText", false, 200) : (base?.range_text ?? ""),
    range_mock: has("rangeMock") ? textField(input.rangeMock, "rangeMock", false, 200) : (base?.range_mock ?? ""),
    range_sub: has("rangeSub") ? textField(input.rangeSub, "rangeSub", false, 200) : (base?.range_sub ?? ""),
  };
  checkDates(values);
  return values;
}

export async function createExam(value: unknown) {
  const row = fields(objectBody(value), null);
  const { data, error } = await getSupabase().from("exam_schedules").insert(row).select("*").single();
  if (error) throwDatabaseError(error);
  return examResponse(data!);
}

export async function updateExam(rawId: string, value: unknown) {
  const id = numericId(rawId);
  const input = objectBody(value);
  const db = getSupabase();
  const found = await db.from("exam_schedules").select("*").eq("id", id).maybeSingle();
  if (found.error) throwDatabaseError(found.error);
  if (!found.data) throw new HttpError(404, "시험 일정을 찾을 수 없습니다.");
  const row = fields(input, found.data);
  const { data, error } = await db.from("exam_schedules").update(row).eq("id", id).select("*").maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "시험 일정을 찾을 수 없습니다.");
  return examResponse(data);
}

export async function deleteExam(rawId: string) {
  const { data, error } = await getSupabase()
    .from("exam_schedules")
    .delete()
    .eq("id", numericId(rawId))
    .select("id");
  if (error) throwDatabaseError(error);
  if (!data?.length) throw new HttpError(404, "시험 일정을 찾을 수 없습니다.");
}

function term(value: unknown, field: string) {
  const t = objectBody(value);
  return {
    academic_year: intField(t.academicYear, `${field}.academicYear`, 2020, 2100),
    semester: intField(t.semester, `${field}.semester`, 1, 2) as 1 | 2,
    exam_kind: choiceField<Kind>(t.examKind, `${field}.examKind`, KINDS),
  };
}
function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}
// 새 학기를 시작할 때 지난 시험의 학교·학년·범위를 복사합니다. 날짜는 shiftDays만큼 옮기고, 이미 있는 학교·학년은 건너뜁니다.
export async function copyTerm(value: unknown) {
  const input = objectBody(value);
  const from = term(input.from, "from");
  const to = term(input.to, "to");
  const shiftDays = input.shiftDays === undefined ? 0 : intField(input.shiftDays, "shiftDays", -400, 400);
  if (from.academic_year === to.academic_year && from.semester === to.semester && from.exam_kind === to.exam_kind)
    throw new HttpError(400, "같은 시험으로는 복사할 수 없습니다.");
  const db = getSupabase();
  const source = await db.from("exam_schedules").select("*").match(from);
  if (source.error) throwDatabaseError(source.error);
  if (!source.data?.length) throw new HttpError(404, "복사할 시험 일정이 없습니다.");
  const rows = source.data.map((r) => ({
    school: r.school,
    grade: r.grade,
    ...to,
    start_date: shift(r.start_date, shiftDays),
    end_date: shift(r.end_date, shiftDays),
    english_date: r.english_date ? shift(r.english_date, shiftDays) : null,
    range_text: "",
    range_mock: "",
    range_sub: "",
  }));
  const { data, error } = await db
    .from("exam_schedules")
    .upsert(rows, { onConflict: "school,grade,academic_year,semester,exam_kind", ignoreDuplicates: true })
    .select("*");
  if (error) throwDatabaseError(error);
  return { copied: data?.length ?? 0, skipped: rows.length - (data?.length ?? 0) };
}
