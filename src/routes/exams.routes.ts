import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/exams.controller";

const router = Router();
router.use(isAuthenticated);
router.get("/", requireRole("manager", "teacher"), controller.list);
router.post("/", requireRole("manager"), controller.create);
router.post("/copy", requireRole("manager"), controller.copy);
router.put("/:id", requireRole("manager"), controller.update);
router.delete("/:id", requireRole("manager"), controller.remove);
export default router;
