import { getSupabase, throwDatabaseError } from "../config/supabase";
import { profileResponse } from "../types/auth.types";
import { ROLES, type Role } from "../types/database.types";
import HttpError from "../utils/httpError";
import { forgetAuth } from "../utils/authCache";
import { emailField, objectBody, phoneField, textField, uuid } from "../utils/input";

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

// 마지막 접속 시각은 Auth가 알고 있습니다. 못 가져와도 목록은 그대로 보여 줍니다.
async function lastSignIns(): Promise<Map<string, string>> {
  try {
    const admin = getSupabase().auth?.admin;
    if (!admin?.listUsers) return new Map();
    const { data, error } = await admin.listUsers({ page: 1, perPage: 200 });
    if (error) return new Map();
    return new Map(data.users.map((u) => [u.id, u.last_sign_in_at ?? ""]));
  } catch {
    return new Map();
  }
}
export async function getAllUsers() {
  const { data, error } = await getSupabase()
    .from("profiles")
    .select("*")
    .eq("is_active", true)
    .order("created_at", { ascending: true });
  if (error) throwDatabaseError(error);
  const seen = await lastSignIns();
  return (data ?? []).map((row) => ({ ...profileResponse(row), lastSignInAt: seen.get(row.id) || null }));
}
const NOTIFY_KEY = /^[a-z][a-z0-9]{0,11}$/;
// 본인의 이름·휴대폰·알림 설정만 고칠 수 있습니다. 역할·활성 상태는 이 경로로 바꿀 수 없습니다.
export async function updateProfile(id: string, body: unknown) {
  const input = objectBody(body);
  const patch: { name?: string; phone?: string; notify?: Record<string, boolean> } = {};
  if (input.name !== undefined) patch.name = textField(input.name, "name", true, 80);
  if (input.phone !== undefined) patch.phone = phoneField(input.phone, "phone");
  if (input.notify !== undefined) {
    const n = objectBody(input.notify);
    const keys = Object.keys(n);
    if (keys.length > 20 || keys.some((k) => !NOTIFY_KEY.test(k) || typeof n[k] !== "boolean"))
      throw new HttpError(400, "알림 설정 값이 올바르지 않습니다.");
    patch.notify = n as Record<string, boolean>;
  }
  if (!Object.keys(patch).length) throw new HttpError(400, "수정할 값을 입력하세요.");
  const { data, error } = await getSupabase()
    .from("profiles")
    .update(patch)
    .eq("id", id)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  forgetAuth(id);
  return profileResponse(data!);
}
export async function changeRoles(id: string, value: unknown) {
  const { roles } = objectBody(value);
  const { data, error } = await getSupabase().rpc("set_acadesk_user_roles", {
    p_user_id: uuid(id),
    p_roles: roleList(roles),
  });
  if (error) throwDatabaseError(error);
  forgetAuth(id);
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
  forgetAuth(id);
}
