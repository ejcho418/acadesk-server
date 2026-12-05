import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/snapshots.controller";

// 월별 학생 명단은 전화번호·수납 정보까지 담고 있어 원장·실장만 열람합니다.
const router = Router();
router.use(isAuthenticated);
router.get("/", requireRole("manager"), controller.list);
router.post("/", requireRole("manager"), controller.take);
router.get("/:month", requireRole("manager"), controller.get);
export default router;
