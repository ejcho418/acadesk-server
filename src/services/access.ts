import { getSupabase, throwDatabaseError } from "../config/supabase";
import { hasRole } from "../middleware/auth.middleware";
import type { AppUser } from "../types/auth.types";

// 선생이 맡은 반의 ID 목록. 원장·실장은 제한이 없으므로 null을 돌려줍니다.
// 로그인 계정이 teachers 행에 연결되어 있어야 "내 반"이 생기며, 연결되지 않은 선생 계정은 빈 목록을 받습니다.
export async function visibleClassIds(actor: AppUser): Promise<number[] | null> {
  if (hasRole(actor, "manager")) return null;
  const db = getSupabase();
  const mine = await db.from("teachers").select("id").eq("profile_id", actor.id);
  if (mine.error) throwDatabaseError(mine.error);
  const teacherIds = (mine.data ?? []).map((row) => row.id);
  if (!teacherIds.length) return [];
  const links = await db
    .from("class_teachers")
    .select("class_id")
    .in("teacher_id", teacherIds);
  if (links.error) throwDatabaseError(links.error);
  return [...new Set((links.data ?? []).map((row) => row.class_id))];
}

// 수납 정보(결제수단·청구 번호·금액)는 원장·실장만 볼 수 있습니다.
export const canSeePayment = (actor: AppUser) => hasRole(actor, "manager");

// 원장·실장은 전체 학생, 선생은 본인이 담당하는 반의 학생만 볼 수 있습니다. null은 제한 없음을 뜻합니다.
export async function visibleStudentIds(actor: AppUser): Promise<number[] | null> {
  const classIds = await visibleClassIds(actor);
  if (classIds === null) return null;
  if (!classIds.length) return [];
  const enrollments = await getSupabase()
    .from("enrollments")
    .select("student_id")
    .in("class_id", classIds);
  if (enrollments.error) throwDatabaseError(enrollments.error);
  return [...new Set((enrollments.data ?? []).map((row) => row.student_id))];
}
