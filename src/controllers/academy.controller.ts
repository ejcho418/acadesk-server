import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/academy.service";

export const get = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await service.getAcademy() });
});
export const update = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.updateAcademy(req.body) });
});
export const promotePreview = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await service.promotePreview() });
});
export const promoteApply = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.promoteApply(req.body) });
});
