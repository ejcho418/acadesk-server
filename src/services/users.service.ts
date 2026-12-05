import { getSupabase, throwDatabaseError } from "../config/supabase";
import { profileResponse } from "../types/auth.types";
import { ROLES, type Role } from "../types/database.types";
import HttpError from "../utils/httpError";
import { emailField, objectBody, textField, uuid } from "../utils/input";

export function roleList(value: unknown): Role[] {
  if (
    !Array.isArray(value) ||
    value.length > ROLES.length ||
    value.some((role) => !ROLES.includes(role as Role))
  )
    throw new HttpError(
      400,
      "roles는 owner, manager, teacher로 이루어진 배열이어야 합니다.",
    );
  return value as Role[];
}

export async function getAllUsers() {
  const { data, error } = await getSupabase()
    .from("profiles")
    .select("*")
    .eq("is_active", true)
    .order("created_at", { ascending: true });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(profileResponse);
}
// 본인 이름만 수정할 수 있습니다. 역할·활성 상태는 이 경로로 바꿀 수 없습니다.
export async function updateProfile(id: string, body: unknown) {
  const input = objectBody(body);
  if (input.name === undefined)
    throw new HttpError(400, "수정할 이름을 입력하세요.");
  const { data, error } = await getSupabase()
    .from("profiles")
    .update({ name: textField(input.name, "name", true, 80) })
    .eq("id", id)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return profileResponse(data!);
}
export async function changeRoles(id: string, value: unknown) {
  const { roles } = objectBody(value);
  const { data, error } = await getSupabase().rpc("set_acadesk_user_roles", {
    p_user_id: uuid(id),
    p_roles: roleList(roles),
  });
  if (error) throwDatabaseError(error);
  return profileResponse(data![0]);
}
// 원장이 직원 계정을 직접 만듭니다. 공개 회원가입은 Supabase Auth 설정에서 꺼 두세요.
export async function createStaff(value: unknown) {
  const input = objectBody(value);
  const email = emailField(input.email);
  const name = textField(input.name, "name", true, 80);
  const roles = input.roles === undefined ? [] : roleList(input.roles);
  if (
    typeof input.password !== "string" ||
    input.password.length < 8 ||
    input.password.length > 72
  )
    throw new HttpError(400, "비밀번호는 8자 이상 72자 이하여야 합니다.");
  const db = getSupabase();
  const created = await db.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
    user_metadata: { name },
  });
  if (created.error) {
    if (created.error.status === 422)
      throw new HttpError(409, "이미 등록된 이메일입니다.");
    if (!created.error.status || created.error.status >= 500)
      throw new HttpError(503, "인증 서버에 연결할 수 없습니다.");
    throw new HttpError(400, "계정을 만들 수 없습니다. 입력값을 확인하세요.");
  }
  const id = created.data.user.id;
  if (roles.length) return changeRoles(id, { roles });
  const { data, error } = await db
    .from("profiles")
    .select("*")
    .eq("id", id)
    .single();
  if (error) throwDatabaseError(error);
  return profileResponse(data!);
}
export async function deactivateAccount(id: string) {
  const { error } = await getSupabase().rpc("deactivate_acadesk_account", {
    p_user_id: uuid(id),
  });
  if (error) throwDatabaseError(error);
}
