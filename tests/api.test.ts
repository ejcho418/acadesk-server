jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
jest.mock("../src/services/students.service");
jest.mock("../src/services/classes.service");
jest.mock("../src/services/teachers.service");
jest.mock("../src/services/users.service");
jest.mock("../src/services/exams.service");
jest.mock("../src/services/snapshots.service");
jest.mock("../src/services/books.service");
jest.mock("../src/services/handouts.service");
jest.mock("../src/services/timetable.service");
jest.mock("../src/services/progress.service");
jest.mock("../src/services/payments.service");
jest.mock("../src/services/academy.service");
import request from "supertest";
import createApp from "../src/app";
import { getSupabase } from "../src/config/supabase";
import * as students from "../src/services/students.service";
import * as classes from "../src/services/classes.service";
import * as users from "../src/services/users.service";
import type { ProfileRow, Role } from "../src/types/database.types";
import { forgetAuth } from "../src/utils/authCache";

const profile: ProfileRow = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "staff@example.test",
  name: "직원",
  roles: [],
  phone: "",
  notify: {},
  is_active: true,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};
const profileQuery = {
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  maybeSingle: jest.fn(),
};
const client = {
  auth: { getUser: jest.fn() },
  from: jest.fn(() => profileQuery),
};
const app = createApp();
function loginAs(roles: Role[]) {
  profileQuery.maybeSingle.mockResolvedValue({
    data: { ...profile, roles },
    error: null,
  });
}
beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getSupabase)
    .mockReturnValue(client as unknown as ReturnType<typeof getSupabase>);
  client.auth.getUser.mockResolvedValue({
    data: { user: { id: profile.id } },
    error: null,
  });
  loginAs([]);
});

type Route = [string, string];
const ownerOnly: Route[] = [
  ["put", "/api/payments/settings"],
  ["put", "/api/academy"],
  ["get", "/api/academy/promote"],
  ["post", "/api/academy/promote"],
  ["get", "/api/users"],
  ["post", "/api/users"],
  ["put", `/api/users/${profile.id}/roles`],
  ["delete", `/api/users/${profile.id}`],
];
const managerWrite: Route[] = [
  ["post", "/api/students"],
  ["post", "/api/students/bulk"],
  ["put", "/api/students/1"],
  ["post", "/api/classes"],
  ["put", "/api/classes/1"],
  ["put", "/api/classes/1/students/2"],
  ["delete", "/api/classes/1/students/2"],
  ["post", "/api/teachers"],
  ["put", "/api/teachers/1"],
  ["post", "/api/exams"],
  ["post", "/api/exams/copy"],
  ["put", "/api/exams/1"],
  ["delete", "/api/exams/1"],
  ["post", "/api/books"],
  ["put", "/api/books/1"],
  ["delete", "/api/books/1"],
  ["post", "/api/timetable/rows"],
  ["put", "/api/timetable/rows/1"],
  ["delete", "/api/timetable/rows/1"],
  ["put", "/api/timetable/columns/1"],
  ["post", "/api/timetable/cells/1/students"],
  ["put", "/api/timetable/cells/1/students/2"],
  ["delete", "/api/timetable/cells/1/students/2"],
  ["post", "/api/timetable/cells/1/fill"],
  ["post", "/api/timetable/reset"],
  // 월별 학생 명단(전화번호·수납 정보 포함)은 읽기도 원장·실장만 가능합니다.
  ["get", "/api/snapshots"],
  ["post", "/api/snapshots"],
  ["get", "/api/snapshots/2026-11"],
];
const paymentRoutes: Route[] = [
  ["get", "/api/payments/settings"],
  ["put", "/api/payments/templates/edu"],
  ["delete", "/api/payments/templates/edu"],
  ["get", "/api/payments/invoices"],
  ["get", "/api/payments/lines"],
  ["get", "/api/payments/students/1/books"],
  ["put", "/api/payments/invoices/1/2026-12"],
  ["put", "/api/payments/invoices/1/2026-12/paid"],
  ["put", "/api/payments/invoices/1/2026-12/sent"],
  ["put", "/api/payments/invoices/1/2026-12/book"],
];
const staffRead: Route[] = [
  ["get", "/api/academy"],
  ["get", "/api/students"],
  ["get", "/api/students/1"],
  ["get", "/api/classes"],
  ["get", "/api/teachers"],
  ["get", "/api/exams"],
  ["get", "/api/books"],
  ["get", "/api/timetable"],
  ["get", "/api/books/1"],
  ["get", "/api/classes/1/books"],
  ["post", "/api/classes/1/books"],
  ["delete", "/api/classes/1/books/2"],
  ["get", "/api/classes/1/handouts"],
  ["put", "/api/classes/1/handouts"],
  ["get", "/api/handouts/exam"],
  ["post", "/api/handouts/exam"],
  ["put", "/api/handouts/exam"],
  ["delete", "/api/handouts/exam"],
  ["get", "/api/handouts/status"],
  ["get", "/api/students/1/materials"],
  ["get", "/api/students/1/progress"],
  ["get", "/api/progress"],
  ["put", "/api/progress"],
];
const all = [...ownerOnly, ...managerWrite, ...paymentRoutes, ...staffRead];
const call = (route: Route, token = "token") =>
  request(app)
    [route[0] as "get"](route[1])
    .set("Authorization", `Bearer ${token}`)
    .send({});

test.each(all)("비로그인 %s %s 요청은 401", async (method, url) => {
  const result = await request(app)[method as "get"](url);
  expect(result.status).toBe(401);
  expect(getSupabase).not.toHaveBeenCalled();
});
test.each(all)("역할이 없는 계정의 %s %s 요청은 403", async (...route) => {
  loginAs([]);
  expect((await call(route)).status).toBe(403);
});
test.each([...ownerOnly, ...managerWrite, ...paymentRoutes])(
  "선생의 %s %s 요청은 403",
  async (...route) => {
    loginAs(["teacher"]);
    expect((await call(route)).status).toBe(403);
  },
);
test.each(staffRead)("선생의 %s %s 조회는 허용", async (...route) => {
  loginAs(["teacher"]);
  expect([200, 201]).toContain((await call(route)).status);
});
test.each(ownerOnly)("실장의 %s %s 요청은 403", async (...route) => {
  loginAs(["manager"]);
  expect((await call(route)).status).toBe(403);
});
test.each([...managerWrite, ...paymentRoutes, ...staffRead])(
  "실장의 %s %s 요청은 허용",
  async (...route) => {
    loginAs(["manager"]);
    expect([200, 201]).toContain((await call(route)).status);
  },
);
test.each(all)("원장의 %s %s 요청은 모두 허용", async (...route) => {
  loginAs(["owner"]);
  expect([200, 201]).toContain((await call(route)).status);
});
test("본인 계정 탈퇴는 역할이 없어도 요청할 수 있고 서비스에 본인 ID만 전달한다", async () => {
  loginAs([]);
  const response = await call(["delete", "/api/users/me"]);
  expect(response.status).toBe(200);
  expect(users.deactivateAccount).toHaveBeenCalledWith(profile.id);
});
test("한 사람이 여러 역할을 가질 수 있다(선생+실장은 실장 권한도 가진다)", async () => {
  loginAs(["teacher", "manager"]);
  expect([200, 201]).toContain((await call(["post", "/api/students"])).status);
  expect((await call(["get", "/api/users"])).status).toBe(403);
});

// [이론: JWT 검증] 아래 대역은 Auth의 검증 실패를 가정해 HTTP 처리를 확인합니다.
test("만료·위조 토큰, 비활성 계정, 누락 프로필을 거절한다", async () => {
  client.auth.getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { status: 401 },
  });
  expect((await call(["get", "/api/auth/me"], "invalid")).status).toBe(401);
  profileQuery.maybeSingle.mockResolvedValueOnce({
    data: { ...profile, is_active: false },
    error: null,
  });
  expect((await call(["get", "/api/auth/me"])).status).toBe(403);
  profileQuery.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  expect((await call(["get", "/api/auth/me"])).status).toBe(403);
});
test("인증 서버 장애는 로그인 오류와 구별한다", async () => {
  client.auth.getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { status: 503 },
  });
  expect((await call(["get", "/api/auth/me"])).status).toBe(503);
  client.auth.getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { name: "AuthRetryableFetchError", status: 0 },
  });
  expect((await call(["get", "/api/auth/me"])).status).toBe(503);
});
test("운영에서는 같은 토큰의 검증 결과를 잠깐 기억하고, 프로필이 바뀌면 바로 잊는다", async () => {
  process.env.AUTH_CACHE_SECONDS = "30";
  try {
    forgetAuth();
    expect((await call(["get", "/api/auth/me"], "cache-token")).status).toBe(200);
    expect((await call(["get", "/api/auth/me"], "cache-token")).status).toBe(200);
    expect(client.auth.getUser).toHaveBeenCalledTimes(1);
    expect(profileQuery.maybeSingle).toHaveBeenCalledTimes(1);
    // 다른 토큰은 따로 검증합니다.
    await call(["get", "/api/auth/me"], "other-token");
    expect(client.auth.getUser).toHaveBeenCalledTimes(2);
    // 프로필이 바뀌면 그 사용자의 기억을 지웁니다(역할 해제·비활성화가 바로 적용됨).
    forgetAuth(profile.id);
    await call(["get", "/api/auth/me"], "cache-token");
    expect(client.auth.getUser).toHaveBeenCalledTimes(3);
    // 검증에 실패한 요청은 기억하지 않습니다.
    forgetAuth();
    client.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } });
    expect((await call(["get", "/api/auth/me"], "bad-token")).status).toBe(401);
    expect((await call(["get", "/api/auth/me"], "bad-token")).status).toBe(200);
  } finally {
    delete process.env.AUTH_CACHE_SECONDS;
    forgetAuth();
  }
});
test("기본(개발·테스트)에서는 기억하지 않고 매번 검증한다", async () => {
  await call(["get", "/api/auth/me"], "t1");
  await call(["get", "/api/auth/me"], "t1");
  expect(client.auth.getUser).toHaveBeenCalledTimes(2);
});
test("역할이 없는 계정도 /me로 자신의 프로필(승인 대기)을 확인할 수 있다", async () => {
  const response = await call(["get", "/api/auth/me"]);
  expect(response.status).toBe(200);
  expect(response.body.data.user).toMatchObject({
    id: profile.id,
    roles: [],
    isActive: true,
  });
  expect(response.body.data.user).not.toHaveProperty("password");
  expect(client.auth.getUser).toHaveBeenCalledWith("token");
});
test("컨트롤러는 검증한 사용자와 요청 값을 서비스에 전달한다", async () => {
  loginAs(["teacher"]);
  await request(app)
    .get("/api/students?q=민&classId=2")
    .set("Authorization", "Bearer token");
  expect(students.listStudents).toHaveBeenCalledWith(
    expect.objectContaining({ id: profile.id, roles: ["teacher"] }),
    expect.objectContaining({ q: "민", classId: "2" }),
  );
  await request(app)
    .put("/api/users/profile")
    .set("Authorization", "Bearer token")
    .send({ name: "이름", roles: ["owner"] });
  expect(users.updateProfile).toHaveBeenCalledWith(profile.id, {
    name: "이름",
    roles: ["owner"],
  });
  expect(classes.listClasses).not.toHaveBeenCalled();
});
test("CORS는 허용한 클라이언트의 Authorization 사전 요청을 허용한다", async () => {
  const response = await request(app)
    .options("/api/users")
    .set("Origin", "http://localhost:5173")
    .set("Access-Control-Request-Method", "GET")
    .set("Access-Control-Request-Headers", "authorization");
  expect(response.status).toBe(204);
  expect(response.headers["access-control-allow-headers"]).toContain(
    "Authorization",
  );
  expect(response.headers["access-control-allow-credentials"]).toBeUndefined();
});
test("health는 인증 없이 응답하고 등록되지 않은 경로는 404", async () => {
  expect((await request(app).get("/health")).body).toEqual({ status: "ok" });
  expect(client.auth.getUser).not.toHaveBeenCalled();
  expect((await request(app).post("/api/auth/login")).status).toBe(404);
  expect((await request(app).get("/api/restaurants")).status).toBe(404);
});
