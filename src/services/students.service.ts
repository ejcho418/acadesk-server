import { getSupabase, throwDatabaseError } from "../config/supabase";
import { canSeePayment, visibleStudentIds } from "./access";
import { placeInClass } from "./timetable.service";
import type { AppUser } from "../types/auth.types";
import type {
  Level,
  Partner,
  PayMethod,
  StudentInsert,
  StudentRow,
} from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  birthYearField,
  booleanField,
  choiceField,
  dateField,
  daysField,
  gradeField,
  numericId,
  objectBody,
  phoneField,
  queryText,
  stringList,
  textField,
} from "../utils/input";

const todayKst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

export function studentResponse(row: StudentRow, withPayment = true) {
  const base = {
    id: row.id,
    name: row.name,
    school: row.school,
    grade: row.grade,
    birthYear: row.birth_year,
    studentPhone: row.student_phone,
    parentPhone: row.parent_phone,
    attendDays: row.attend_days,
    partner: row.partner,
    family: row.family,
    level: row.level,
    isActive: row.is_active,
    leftOn: row.left_on,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  // 선생에게는 결제수단·청구서 번호를 아예 내려보내지 않습니다(화면에서 숨기는 것만으로는 부족합니다).
  return withPayment
    ? { ...base, payMethod: row.pay_method, payTel: row.pay_tel }
    : base;
}

export async function listStudents(
  actor: AppUser,
  query: { q?: unknown; classId?: unknown; status?: unknown },
) {
  const db = getSupabase();
  let ids = await visibleStudentIds(actor);
  const classId = queryText(query.classId);
  if (classId) {
    const members = await db
      .from("enrollments")
      .select("student_id")
      .eq("class_id", numericId(classId));
    if (members.error) throwDatabaseError(members.error);
    const inClass = (members.data ?? []).map((row) => row.student_id);
    ids = ids === null ? inClass : inClass.filter((id) => ids!.includes(id));
  }
  if (ids !== null && !ids.length) return [];
  let request = db.from("students").select("*").order("name").limit(500);
  if (ids !== null) request = request.in("id", ids);
  // 기본은 재원생만, status=all이면 퇴원생도 포함합니다.
  if (queryText(query.status) !== "all") request = request.eq("is_active", true);
  const keyword = queryText(query.q);
  if (keyword) {
    if (keyword.length > 50) throw new HttpError(400, "검색어가 너무 깁니다.");
    request = request.ilike("name", `%${keyword.replace(/[\\%_]/g, "\\$&")}%`);
  }
  const { data, error } = await request;
  if (error) throwDatabaseError(error);
  const withPayment = canSeePayment(actor);
  return (data ?? []).map((row) => studentResponse(row, withPayment));
}

export async function getStudent(actor: AppUser, rawId: string) {
  const id = numericId(rawId);
  const ids = await visibleStudentIds(actor);
  // 담당 반이 아닌 학생은 존재 여부도 알려 주지 않습니다.
  if (ids !== null && !ids.includes(id))
    throw new HttpError(404, "학생을 찾을 수 없습니다.");
  const { data, error } = await getSupabase()
    .from("students")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "학생을 찾을 수 없습니다.");
  return studentResponse(data, canSeePayment(actor));
}

// 요청 본문에서 허용한 필드만 복사합니다. id·is_active 같은 관리 필드는 생성 시 입력받지 않습니다.
function studentFields(input: Record<string, unknown>, partial: boolean) {
  const fields: Partial<StudentInsert> = {};
  const has = (key: string) => input[key] !== undefined;
  if (!partial || has("name"))
    fields.name = textField(input.name, "name", true, 80);
  if (!partial || has("school"))
    fields.school = textField(input.school, "school", true, 100);
  if (!partial || has("grade")) fields.grade = gradeField(input.grade);
  if (has("birthYear")) fields.birth_year = birthYearField(input.birthYear);
  if (has("studentPhone"))
    fields.student_phone = phoneField(input.studentPhone, "studentPhone");
  if (has("parentPhone"))
    fields.parent_phone = phoneField(input.parentPhone, "parentPhone");
  if (has("attendDays")) fields.attend_days = daysField(input.attendDays, "attendDays");
  if (has("partner"))
    fields.partner = choiceField<Partner>(input.partner, "partner", ["", "싹수학", "형제자매"]);
  if (has("family")) fields.family = stringList(input.family, "family");
  if (has("payMethod"))
    fields.pay_method = choiceField<PayMethod>(input.payMethod, "payMethod", ["결제선생", "현장결제", "계좌이체"]);
  if (has("payTel")) fields.pay_tel = textField(input.payTel, "payTel", false, 40);
  if (has("level"))
    fields.level = choiceField<Level>(input.level, "level", ["", "hi", "mid", "low"]);
  // 퇴원 처리(isActive=false)는 퇴원일을 함께 남기고(안 보내면 오늘, 한국 시간), 재원 복귀(true)는 퇴원일을 지웁니다.
  if (partial && has("isActive")) {
    fields.is_active = booleanField(input.isActive, "isActive");
    fields.left_on = fields.is_active
      ? null
      : has("leftOn")
        ? dateField(input.leftOn, "leftOn")
        : todayKst();
  }
  return fields;
}

// classId를 함께 보내면 등록과 동시에 그 반에 배정합니다(반이 없으면 학생을 만들기 전에 거절합니다).
export async function createStudent(value: unknown) {
  const input = objectBody(value);
  const fields = studentFields(input, false) as StudentInsert;
  const classId =
    input.classId === undefined || input.classId === null
      ? null
      : typeof input.classId === "number" && Number.isSafeInteger(input.classId) && input.classId > 0
        ? input.classId
        : (() => { throw new HttpError(400, "'classId'가 올바르지 않습니다."); })();
  const db = getSupabase();
  if (classId !== null) {
    const found = await db.from("classes").select("id").eq("id", classId).maybeSingle();
    if (found.error) throwDatabaseError(found.error);
    if (!found.data) throw new HttpError(400, "배정할 반을 찾을 수 없습니다.");
  }
  const { data, error } = await db.from("students").insert(fields).select("*").single();
  if (error) throwDatabaseError(error);
  if (classId !== null) {
    const rowId = input.rowId === undefined || input.rowId === null
      ? undefined
      : typeof input.rowId === "number" && Number.isSafeInteger(input.rowId) && input.rowId > 0
        ? input.rowId
        : (() => { throw new HttpError(400, "'rowId'가 올바르지 않습니다."); })();
    await placeInClass(data!.id, classId, rowId);
    const fresh = await db.from("students").select("*").eq("id", data!.id).single();
    if (fresh.error) throwDatabaseError(fresh.error);
    return studentResponse(fresh.data!);
  }
  return studentResponse(data!);
}

// 엑셀 업로드: 여러 명을 한 번에 등록합니다. 전부 검증한 뒤 한 번에 넣으므로 일부만 들어가는 일이 없습니다.
export async function createStudents(value: unknown) {
  const input = objectBody(value);
  if (!Array.isArray(input.students) || input.students.length < 1 || input.students.length > 300)
    throw new HttpError(400, "'students'는 1~300명의 목록이어야 합니다.");
  const rows = input.students.map((raw, i) => {
    try {
      // 한 번에 넣을 때는 모든 줄의 칸이 같아야 하므로 빠진 값은 기본값으로 채웁니다.
      return {
        birth_year: null, student_phone: "", parent_phone: "", attend_days: "", partner: "", family: [], pay_method: "현장결제", pay_tel: "", level: "",
        ...(studentFields(objectBody(raw), false) as StudentInsert),
      } as StudentInsert;
    } catch (e) {
      if (e instanceof HttpError) throw new HttpError(400, `${i + 1}번째 학생: ${e.message}`);
      throw e;
    }
  });
  const names = rows.map((r) => r.name);
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new HttpError(409, `같은 이름이 두 번 들어 있어요: ${dup}`);
  const db = getSupabase();
  const exist = await db.from("students").select("name").in("name", names);
  if (exist.error) throwDatabaseError(exist.error);
  if (exist.data?.length) throw new HttpError(409, `이미 있는 이름이에요: ${exist.data.map((x) => x.name).slice(0, 5).join(", ")}`);
  const made = await db.from("students").insert(rows).select("id");
  if (made.error) throwDatabaseError(made.error);
  return { created: made.data?.length ?? rows.length };
}

export async function updateStudent(rawId: string, value: unknown) {
  const id = numericId(rawId);
  const fields = studentFields(objectBody(value), true);
  if (!Object.keys(fields).length)
    throw new HttpError(400, "수정할 값을 입력하세요.");
  const { data, error } = await getSupabase()
    .from("students")
    .update(fields)
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "학생을 찾을 수 없습니다.");
  return studentResponse(data);
}
