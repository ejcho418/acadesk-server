import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/users.controller";

const router = Router();
router.use(isAuthenticated);
router.get("/profile", controller.profile);
router.put("/profile", controller.updateProfile);
// 본인 계정 탈퇴(마지막 원장은 서버가 막습니다). 반드시 /:userId보다 먼저 선언합니다.
router.delete("/me", controller.leave);
// 직원 계정과 역할 관리는 원장 전용입니다(원장은 requireRole을 항상 통과하므로 허용 역할 목록은 비웁니다).
router.get("/", requireRole(), controller.list);
router.post("/", requireRole(), controller.create);
router.put("/:userId/roles", requireRole(), controller.changeRoles);
router.delete("/:userId", requireRole(), controller.deactivate);
export default router;
