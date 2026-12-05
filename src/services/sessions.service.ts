import { getSupabase, throwDatabaseError } from "../config/supabase";
import HttpError from "../utils/httpError";
import { uuid } from "../utils/input";

// Bearer 토큰(이미 Auth가 검증한 것)의 session_id 값: 지금 요청을 보낸 기기의 세션입니다.
export function sessionIdOf(authorization: string | undefined): string | null {
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { session_id?: unknown };
    return typeof claims.session_id === "string" ? claims.session_id : null;
  } catch {
    return null;
  }
}

// 본인 계정에 로그인된 기기 목록(가장 최근에 쓴 순서). 지금 기기는 current로 표시합니다.
export async function listSessions(userId: string, currentId: string | null) {
  const { data, error } = await getSupabase().rpc("list_acadesk_sessions", { p_user_id: userId });
  if (error) throwDatabaseError(error);
  return (data ?? []).map((s) => ({
    id: s.id,
    userAgent: s.user_agent ?? "",
    ip: s.ip ?? "",
    createdAt: s.created_at,
    lastActiveAt: s.refreshed_at ?? s.created_at,
    current: s.id === currentId,
  }));
}

// 다른 기기의 로그인을 끊습니다. 지금 기기는 로그아웃 버튼으로 끊으므로 여기서는 거절합니다.
export async function revokeSession(userId: string, rawId: string, currentId: string | null) {
  const id = uuid(rawId);
  if (id === currentId) throw new HttpError(400, "지금 쓰는 기기는 로그아웃 버튼으로 나가 주세요.");
  const { data, error } = await getSupabase().rpc("revoke_acadesk_session", { p_user_id: userId, p_session_id: id });
  if (error) throwDatabaseError(error);
  if (!data?.length) throw new HttpError(404, "이미 로그아웃된 기기이거나 찾을 수 없습니다.");
}
