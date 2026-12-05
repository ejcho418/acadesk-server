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
// 반별 일반 교재 목록과 배부 체크(선생은 맡은 반만)
router.get("/:id/books", requireRole("manager", "teacher"), books.classBooks);
router.post("/:id/books", requireRole("manager", "teacher"), books.addClassBook);
router.delete("/:id/books/:bookId", requireRole("manager", "teacher"), books.removeClassBook);
router.get("/:id/handouts", requireRole("manager", "teacher"), books.classHandouts);
router.put("/:id/handouts", requireRole("manager", "teacher"), books.setClassHandout);
export default router;
