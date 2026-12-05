import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/teachers.service";

export const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { teachers: await service.listTeachers(req.auth!) } });
});
export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { teacher: await service.createTeacher(req.body) } });
});
export const update = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { teacher: await service.updateTeacher(req.auth!, req.params.id, req.body) },
  });
});
