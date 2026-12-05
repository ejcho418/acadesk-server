import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/classes.service";

export const list = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { classes: await service.listClasses(req.auth!) },
  });
});
export const create = asyncHandler(async (req, res) => {
  res
    .status(201)
    .json({ success: true, data: { class: await service.createClass(req.body) } });
});
export const update = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { class: await service.updateClass(req.params.id, req.body) },
  });
});
export const assign = asyncHandler(async (req, res) => {
  await service.assignStudent(req.params.id, req.params.studentId);
  res.json({ success: true });
});
export const unassign = asyncHandler(async (req, res) => {
  await service.unassignStudent(req.params.id, req.params.studentId);
  res.json({ success: true });
});
