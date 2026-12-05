import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/users.service";
import * as sessions from "../services/sessions.service";

export const profile = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { user: req.auth } });
});
export const listSessions = asyncHandler(async (req, res) => {
  const current = sessions.sessionIdOf(req.get("authorization"));
  res.json({ success: true, data: { sessions: await sessions.listSessions(req.auth!.id, current) } });
});
export const revokeSession = asyncHandler(async (req, res) => {
  await sessions.revokeSession(req.auth!.id, String(req.params.sessionId), sessions.sessionIdOf(req.get("authorization")));
  res.json({ success: true, message: "그 기기를 로그아웃시켰습니다." });
});
export const updateProfile = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { user: await service.updateProfile(req.auth!.id, req.body) },
  });
});
export const list = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: { users: await service.getAllUsers() } });
});
export const create = asyncHandler(async (req, res) => {
  res
    .status(201)
    .json({ success: true, data: { user: await service.createStaff(req.body) } });
});
export const changeRoles = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { user: await service.changeRoles(req.params.userId, req.body) },
  });
});
export const deactivate = asyncHandler(async (req, res) => {
  await service.deactivateAccount(req.params.userId);
  res.json({ success: true, message: "계정을 비활성화했습니다." });
});
export const leave = asyncHandler(async (req, res) => {
  await service.deactivateAccount(req.auth!.id);
  res.json({ success: true, message: "탈퇴 처리했습니다." });
});
