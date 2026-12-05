import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/timetable.service";

export const get = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getTimetable(req.auth!) });
});
export const addStudent = asyncHandler(async (req, res) => {
  await service.addStudentToCell(req.params.cellId, req.body);
  res.status(201).json({ success: true });
});
export const removeStudent = asyncHandler(async (req, res) => {
  await service.removeStudentFromCell(req.params.cellId, req.params.studentId);
  res.json({ success: true });
});
export const updateSeat = asyncHandler(async (req, res) => {
  await service.updateSeat(req.params.cellId, req.params.studentId, req.body);
  res.json({ success: true });
});
export const fillCell = asyncHandler(async (req, res) => {
  await service.fillCell(req.params.cellId);
  res.json({ success: true });
});
export const createRow = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { row: await service.createRow(req.body) } });
});
export const updateRow = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { row: await service.updateRow(req.params.id, req.body) } });
});
export const deleteRow = asyncHandler(async (req, res) => {
  await service.deleteRow(req.params.id);
  res.json({ success: true });
});
export const updateColumn = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { class: await service.updateColumn(req.params.classId, req.body) } });
});
export const reset = asyncHandler(async (_req, res) => {
  await service.resetTimetable();
  res.json({ success: true });
});
