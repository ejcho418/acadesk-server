import { Router } from "express";
import { isAuthenticated, requireRole } from "../middleware/auth.middleware";
import * as controller from "../controllers/payments.controller";

// 수납: 원장·실장만 봅니다(선생은 금액을 볼 수 없습니다).
const router = Router();
router.use(isAuthenticated, requireRole("manager"));
router.get("/settings", controller.settings);
// 수납 설정(학년별 교육비·할인율 등)은 원장만 바꿉니다. 청구 문구는 실장도 고칩니다.
router.put("/settings", requireRole(), controller.updateSettings);
router.put("/templates/:kind", controller.saveTemplate);
router.delete("/templates/:kind", controller.resetTemplate);
router.get("/invoices", controller.invoices);
router.get("/lines", controller.lines);
router.get("/students/:studentId/books", controller.bookCandidates);
router.put("/invoices/:studentId/:month", controller.saveInvoice);
router.put("/invoices/:studentId/:month/paid", controller.setPaid);
router.put("/invoices/:studentId/:month/sent", controller.setSent);
router.put("/invoices/:studentId/:month/book", controller.setBook);
export default router;
