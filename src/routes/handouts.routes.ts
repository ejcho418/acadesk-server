import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/books.controller";

// 내신 명단과 교재별 배부 현황. 선생은 맡은 반 학생 것만 보고 고칠 수 있습니다.
const router = Router();
router.use(isAuthenticated);
router.get("/exam", requireRole("manager", "teacher"), controller.exam);
router.post("/exam", requireRole("manager", "teacher"), controller.addExam);
router.put("/exam", requireRole("manager", "teacher"), controller.setExamDone);
router.delete("/exam", requireRole("manager", "teacher"), controller.removeExam);
router.get("/status", requireRole("manager", "teacher"), controller.examStatus);
export default router;
