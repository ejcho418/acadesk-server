import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/payments.service";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] ?? "" : v ?? "");

export const settings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getSettings(req.auth!) });
});
export const updateSettings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.updateSettings(req.auth!, req.body) });
});
export const saveTemplate = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.saveTemplate(req.auth!, one(req.params.kind), req.body) });
});
export const resetTemplate = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.resetTemplate(req.auth!, one(req.params.kind)) });
});
export const invoices = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.listInvoices(req.auth!, req.query) });
});
export const lines = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.listLines(req.auth!, req.query) });
});
export const saveInvoice = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { invoice: await service.saveInvoice(req.auth!, one(req.params.studentId), one(req.params.month), req.body) } });
});
export const setPaid = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { invoice: await service.setPaid(req.auth!, one(req.params.studentId), one(req.params.month), req.body) } });
});
export const setSent = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { invoice: await service.setSent(req.auth!, one(req.params.studentId), one(req.params.month), req.body) } });
});
export const setBook = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { invoice: await service.setBook(req.auth!, one(req.params.studentId), one(req.params.month), req.body) } });
});
export const bookCandidates = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.bookCandidates(req.auth!, one(req.params.studentId)) });
});
