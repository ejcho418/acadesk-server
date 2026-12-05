import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/students.service";

export const list = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { students: await service.listStudents(req.auth!, req.query) },
  });
});
export const get = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { student: await service.getStudent(req.auth!, req.params.id) },
  });
});
export const create = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: { student: await service.createStudent(req.body) },
  });
});
export const update = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { student: await service.updateStudent(req.params.id, req.body) },
  });
});
export const createMany = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await service.createStudents(req.body) });
});
