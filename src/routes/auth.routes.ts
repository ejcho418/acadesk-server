import { Router } from "express";
import { isAuthenticated } from "../middleware/auth.middleware";
import { profile, listSessions, revokeSession } from "../controllers/users.controller";

export default function createAuthRouter() {
  const router = Router();
  // 가입·로그인·갱신·로그아웃·비밀번호 변경은 브라우저 Supabase Auth SDK가 담당합니다.
  // 역할이 아직 없는 계정도 자신의 프로필(승인 대기 상태)은 확인할 수 있습니다.
  router.get("/me", isAuthenticated, profile);
  // 로그인된 기기(세션) 목록과 다른 기기 로그아웃: 본인 계정의 세션만 다룹니다.
  router.get("/sessions", isAuthenticated, listSessions);
  router.delete("/sessions/:sessionId", isAuthenticated, revokeSession);
  return router;
}
