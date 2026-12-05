import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/exams.service";

export const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { exams: await service.listExams(req.query) } });
});
export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { exam: await service.createExam(req.body) } });
});
export const update = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { exam: await service.updateExam(req.params.id, req.body) } });
});
export const remove = asyncHandler(async (req, res) => {
  await service.deleteExam(req.params.id);
  res.json({ success: true });
});
export const copy = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.copyTerm(req.body) });
});
