import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/snapshots.service";

export const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { snapshots: await service.listSnapshots(req.auth!) } });
});
export const get = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { snapshot: await service.getSnapshot(req.params.month) } });
});
export const take = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { snapshot: await service.takeSnapshot(req.auth!) } });
});
