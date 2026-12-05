import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/timetable.controller";

// 시간표: 조회는 원장·실장·선생(선생은 맡은 반만), 고치기는 원장·실장만
const router = Router();
router.use(isAuthenticated);
router.get("/", requireRole("manager", "teacher"), controller.get);
router.post("/rows", requireRole("manager"), controller.createRow);
router.put("/rows/:id", requireRole("manager"), controller.updateRow);
router.delete("/rows/:id", requireRole("manager"), controller.deleteRow);
router.put("/columns/:classId", requireRole("manager"), controller.updateColumn);
router.post("/cells/:cellId/students", requireRole("manager"), controller.addStudent);
router.put("/cells/:cellId/students/:studentId", requireRole("manager"), controller.updateSeat);
router.delete("/cells/:cellId/students/:studentId", requireRole("manager"), controller.removeStudent);
router.post("/cells/:cellId/fill", requireRole("manager"), controller.fillCell);
router.post("/reset", requireRole("manager"), controller.reset);
export default router;
