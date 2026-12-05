import { getSupabase, throwDatabaseError } from "../config/supabase";
import { hasRole } from "../middleware/auth.middleware";
import type { AppUser } from "../types/auth.types";
import type { TeacherRow, Title } from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  booleanField,
  choiceField,
  numericId,
  objectBody,
  textField,
  uuid,
} from "../utils/input";

const TITLES: readonly Title[] = ["원장님", "실장님", "선생님"];

// 계정 연결(profileId)은 원장·실장에게만 내려보냅니다. 선생은 이름·호칭만 봅니다.
export function teacherResponse(row: TeacherRow, withAccount: boolean) {
  const base = { id: row.id, name: row.name, title: row.title, isActive: row.is_active };
  return withAccount ? { ...base, profileId: row.profile_id } : base;
}

export async function listTeachers(actor: AppUser) {
  const { data, error } = await getSupabase()
    .from("teachers")
    .select("*")
    .order("id");
  if (error) throwDatabaseError(error);
  const withAccount = hasRole(actor, "manager");
  return (data ?? []).map((row) => teacherResponse(row, withAccount));
}

export async function createTeacher(value: unknown) {
  const input = objectBody(value);
  const row = {
    name: textField(input.name, "name", true, 40),
    title: input.title === undefined ? "선생님" : choiceField(input.title, "title", TITLES),
  };
  const { data, error } = await getSupabase().from("teachers").insert(row).select("*").single();
  if (error) throwDatabaseError(error);
  return teacherResponse(data!, true);
}

export async function updateTeacher(actor: AppUser, rawId: string, value: unknown) {
  const id = numericId(rawId);
  const input = objectBody(value);
  const update: Partial<Pick<TeacherRow, "name" | "title" | "is_active" | "profile_id">> = {};
  if (input.name !== undefined) update.name = textField(input.name, "name", true, 40);
  if (input.title !== undefined) update.title = choiceField(input.title, "title", TITLES);
  if (input.isActive !== undefined) update.is_active = booleanField(input.isActive, "isActive");
  if (input.profileId !== undefined) {
    // 로그인 계정을 연결하면 그 계정이 이 선생님의 반 학생을 볼 수 있게 되므로 원장만 바꿉니다.
    if (!actor.roles.includes("owner"))
      throw new HttpError(403, "계정 연결은 원장만 할 수 있습니다.");
    update.profile_id = input.profileId === null ? null : uuid(String(input.profileId));
  }
  if (!Object.keys(update).length) throw new HttpError(400, "수정할 값을 입력하세요.");
  const { data, error } = await getSupabase()
    .from("teachers")
    .update(update)
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "선생님을 찾을 수 없습니다.");
  return teacherResponse(data, true);
}
