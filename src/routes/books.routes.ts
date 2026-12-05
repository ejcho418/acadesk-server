import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/books.controller";

const router = Router();
router.use(isAuthenticated);
router.get("/", requireRole("manager", "teacher"), controller.list);
router.post("/", requireRole("manager"), controller.create);
router.get("/:id", requireRole("manager", "teacher"), controller.get);
router.put("/:id", requireRole("manager"), controller.update);
router.delete("/:id", requireRole("manager"), controller.remove);
export default router;
