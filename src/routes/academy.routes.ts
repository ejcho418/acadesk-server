import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/academy.controller";

// 학원 설정: 읽기는 직원 모두(시간표·교재 화면의 선택 목록), 바꾸기와 학년 올리기는 원장만 합니다.
const router = Router();
router.use(isAuthenticated);
router.get("/", requireRole("manager", "teacher"), controller.get);
router.put("/", requireRole(), controller.update);
router.get("/promote", requireRole(), controller.promotePreview);
router.post("/promote", requireRole(), controller.promoteApply);
export default router;
