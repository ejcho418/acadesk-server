import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/teachers.controller";

const router = Router();
router.use(isAuthenticated);
router.get("/", requireRole("manager", "teacher"), controller.list);
router.post("/", requireRole("manager"), controller.create);
router.put("/:id", requireRole("manager"), controller.update);
export default router;
