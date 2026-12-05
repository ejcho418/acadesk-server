import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/progress.controller";

// 진도 입력: 원장·실장·선생 모두 쓰고, 선생은 맡은 반만 보고 저장합니다.
const router = Router();
router.use(isAuthenticated);
router.get("/", requireRole("manager", "teacher"), controller.list);
router.put("/", requireRole("manager", "teacher"), controller.save);
export default router;
