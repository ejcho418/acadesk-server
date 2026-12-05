import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/progress.service";

export const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { sessions: await service.listSessions(req.auth!, req.query) } });
});
export const save = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.saveSession(req.auth!, req.body) });
});
export const ofStudent = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { progress: await service.studentProgress(req.auth!, req.params.id, req.query) } });
});
