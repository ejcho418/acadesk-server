import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/students.controller";
import * as books from "../controllers/books.controller";
import * as progress from "../controllers/progress.controller";

const router = Router();
router.use(isAuthenticated);
router.get("/", requireRole("manager", "teacher"), controller.list);
router.get("/:id", requireRole("manager", "teacher"), controller.get);
router.get("/:id/materials", requireRole("manager", "teacher"), books.studentMaterials);
router.get("/:id/progress", requireRole("manager", "teacher"), progress.ofStudent);
router.post("/", requireRole("manager"), controller.create);
router.post("/bulk", requireRole("manager"), controller.createMany);
router.put("/:id", requireRole("manager"), controller.update);
export default router;
