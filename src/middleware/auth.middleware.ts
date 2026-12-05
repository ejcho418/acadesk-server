import type { RequestHandler } from "express";
import { getSupabase, throwDatabaseError } from "../config/supabase";
import { profileResponse } from "../types/auth.types";
import type { Role } from "../types/database.types";
import HttpError from "../utils/httpError";
import asyncHandler from "../utils/asyncHandler";
import { getCachedAuth, setCachedAuth } from "../utils/authCache";

export const isAuthenticated = asyncHandler(async (req, _res, next) => {
  // [이론: HTTP의 무상태성·토큰] 매 요청의 증표를 읽습니다. Bearer 형식만 맞는다고 인증된 것은 아닙니다.
  const match = req.get("authorization")?.match(/^Bearer\s+(\S+)$/i);
  if (!match) throw new HttpError(401, "로그인이 필요합니다.");
  // [이론: 지연 시간] 방금 검증한 같은 토큰이면 Auth·DB 왕복 없이 기억해 둔 사용자를 씁니다(짧은 시간만, 프로필 변경 시 즉시 삭제).
  const cached = getCachedAuth(match[1]);
  if (cached) {
    req.auth = cached;
    return next();
  }
  const db = getSupabase();
  // [이론: JWT 검증] Supabase Auth에 검증을 맡깁니다. 디코딩한 값만으로 신원을 인정하지 않습니다.
  const { data, error } = await db.auth.getUser(match[1]);
  if (error) {
    if (!error.status || error.status >= 500)
      throw new HttpError(503, "인증 서버에 연결할 수 없습니다.");
    throw new HttpError(401, "로그인이 만료되었거나 유효하지 않습니다.");
  }
  if (!data.user) throw new HttpError(401, "로그인이 필요합니다.");
  // [이론: 계정과 사용자 ID] 요청 본문의 ID가 아니라 검증 결과의 UUID로 앱 프로필을 찾습니다.
  const result = await db
    .from("profiles")
    .select("*")
    .eq("id", data.user.id)
    .maybeSingle();
  if (result.error) throwDatabaseError(result.error);
  if (!result.data)
    throw new HttpError(
      403,
      "사용자 프로필이 없습니다. Supabase 스키마 설정을 확인하세요.",
    );
  if (!result.data.is_active)
    throw new HttpError(403, "비활성화된 계정입니다.");
  req.auth = profileResponse(result.data);
  setCachedAuth(match[1], req.auth);
  next();
});
// [이론: 인증과 인가] 로그인(인증)과 작업 허용(인가)은 별개입니다. 원장(owner)은 모든 업무 권한을 가집니다.
export function hasRole(
  auth: { roles: readonly Role[] } | undefined,
  ...allowed: Role[]
): boolean {
  const roles = auth?.roles ?? [];
  return roles.includes("owner") || allowed.some((role) => roles.includes(role));
}
export function requireRole(...allowed: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!hasRole(req.auth, ...allowed))
      return next(new HttpError(403, "이 작업을 할 권한이 없습니다."));
    next();
  };
}
