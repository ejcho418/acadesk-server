import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/users.controller";

const router = Router();
router.use(isAuthenticated);
router.get("/profile", controller.profile);
router.put("/profile", controller.updateProfile);
// 직원 계정과 역할 관리는 원장 전용입니다(원장은 requireRole을 항상 통과하므로 허용 역할 목록은 비웁니다).
router.get("/", requireRole(), controller.list);
router.post("/", requireRole(), controller.create);
router.put("/:userId/roles", requireRole(), controller.changeRoles);
router.delete("/:userId", requireRole(), controller.deactivate);
export default router;
