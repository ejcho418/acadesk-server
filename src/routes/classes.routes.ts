import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/classes.controller";
import * as books from "../controllers/books.controller";

const router = Router();
router.use(isAuthenticated);
router.get("/", requireRole("manager", "teacher"), controller.list);
router.post("/", requireRole("manager"), controller.create);
router.put("/:id", requireRole("manager"), controller.update);
router.put("/:id/students/:studentId", requireRole("manager"), controller.assign);
router.delete("/:id/students/:studentId", requireRole("manager"), controller.unassign);
// 이 반 학생들이 받는 일반 교재(선생은 맡은 반만)
router.get("/:id/books", requireRole("manager", "teacher"), books.classBooks);
export default router;
