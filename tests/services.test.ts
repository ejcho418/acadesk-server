// 시간표 자리 배정은 진짜 Postgres로 도는 integration 테스트에서 확인하므로, 여기서는 호출만 확인합니다.
jest.mock("../src/services/timetable.service", () => ({ placeInClass: jest.fn(), unplaceFromClass: jest.fn() }));
jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import { getSupabase } from "../src/config/supabase";
import { placeInClass, unplaceFromClass } from "../src/services/timetable.service";
import * as classes from "../src/services/classes.service";
import * as students from "../src/services/students.service";
import * as teachers from "../src/services/teachers.service";
import * as users from "../src/services/users.service";
import * as sessions from "../src/services/sessions.service";
import * as exams from "../src/services/exams.service";
import * as snapshots from "../src/services/snapshots.service";
import * as books from "../src/services/books.service";
import * as handouts from "../src/services/handouts.service";
import type { AppUser } from "../src/types/auth.types";

// supabase-js 쿼리 빌더 대역: 호출한 메서드를 기록하고, await하면 테이블별로 준비한 응답을 순서대로 돌려줍니다.
type Result = { data: unknown; error: unknown };
type Call = { table: string; ops: [string, unknown[]][] };
let calls: Call[];
let responses: Record<string, Result[]>;
function chain(table: string) {
  const call: Call = { table, ops: [] };
  calls.push(call);
  const proxy: unknown = new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop !== "string") return undefined;
        if (prop === "then") {
          const result = responses[table]?.shift() ?? { data: [], error: null };
          return (ok: (v: Result) => unknown, fail: (e: unknown) => unknown) =>
            Promise.resolve(result).then(ok, fail);
        }
        return (...args: unknown[]) => {
          call.ops.push([prop, args]);
          return proxy;
        };
      },
    },
  );
  return proxy;
}
const client = {
  from: jest.fn((table: string) => chain(table)),
  rpc: jest.fn(),
  auth: { admin: { createUser: jest.fn() } },
};
const ops = (table: string) =>
  calls.filter((c) => c.table === table).flatMap((c) => c.ops);
const has = (table: string, op: string, ...args: unknown[]) =>
  ops(table).some(
    ([name, a]) => name === op && JSON.stringify(a) === JSON.stringify(args),
  );

const studentRow = {
  id: 5,
  name: "김가온",
  school: "가온초",
  grade: "초3",
  birth_year: 2016,
  student_phone: "",
  parent_phone: "010-0000-2000",
  attend_days: "월/수",
  partner: "",
  family: [] as string[],
  pay_method: "결제선생",
  pay_tel: "010-0000-2000",
  level: "mid",
  is_active: true,
  left_on: null,
  created_at: "",
  updated_at: "",
};
const actor = (roles: AppUser["roles"]): AppUser => ({
  id: "11111111-1111-4111-8111-111111111111",
  email: "staff@example.test",
  name: "직원",
  roles,
  phone: "",
  notify: {},
  isActive: true,
  createdAt: "",
  updatedAt: "",
});
beforeEach(() => {
  jest.clearAllMocks();
  calls = [];
  responses = {};
  jest
    .mocked(getSupabase)
    .mockReturnValue(client as unknown as ReturnType<typeof getSupabase>);
});

describe("학생", () => {
  test("생성은 허용한 필드만 복사하고 id·관리 필드를 입력에서 받지 않는다", async () => {
    responses.students = [{ data: studentRow, error: null }];
    const result = await students.createStudent({
      id: 99,
      isActive: false,
      created_at: "2000-01-01",
      name: " 김가온 ",
      school: "가온초",
      grade: "초3",
      birthYear: 2016,
      parentPhone: "010-0000-2000",
      payMethod: "결제선생",
      partner: "싹수학",
      family: [" 김하나 동생 "],
      attendDays: "수, 월",
      level: "hi",
    });
    expect(
      has("students", "insert", {
        name: "김가온",
        school: "가온초",
        grade: "초3",
        birth_year: 2016,
        parent_phone: "010-0000-2000",
        attend_days: "월/수",
        partner: "싹수학",
        family: ["김하나 동생"],
        pay_method: "결제선생",
        level: "hi",
      }),
    ).toBe(true);
    expect(result).toMatchObject({ id: 5, birthYear: 2016, payMethod: "결제선생" });
  });
  test.each([
    undefined,
    {},
    { name: " ", school: "가온초", grade: "초3" },
    { name: "가", school: "가온초", grade: "초7" },
    { name: "가", school: "가온초", grade: "중등" },
    { name: "가", school: "가온초", grade: "초3", birthYear: 1800 },
    { name: "가", school: "가온초", grade: "초3", parentPhone: "전화번호" },
    { name: "가", school: "가온초", grade: "초3", partner: "친구" },
    { name: "가", school: "가온초", grade: "초3", payMethod: "현금" },
    { name: "가", school: "가온초", grade: "초3", level: "top" },
    { name: "가", school: "가온초", grade: "초3", attendDays: "mon" },
    { name: "가", school: "가온초", grade: "초3", family: "형" },
    { name: "가", school: "가온초", grade: "초3", family: new Array(11).fill("가족") },
    { name: "가", school: "가온초", grade: "초3", payTel: "0".repeat(41) },
    { name: "가", school: "가온초", grade: "초3", classId: "7" },
  ])("잘못된 학생 입력을 거절한다: %p", async (input) => {
    await expect(students.createStudent(input)).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(client.from).not.toHaveBeenCalled();
  });
  test("부분 수정은 보낸 필드만 바꾸고 퇴원 처리(isActive)를 허용한다", async () => {
    responses.students = [{ data: studentRow, error: null }];
    await students.updateStudent("5", { isActive: false, partner: "형제자매", level: "" });
    expect(
      has("students", "update", {
        partner: "형제자매",
        level: "",
        is_active: false,
        left_on: new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10),
      }),
    ).toBe(true);
  });
  test("퇴원일을 보내면 그 날짜를 기록하고, 재원 복귀는 퇴원일을 지운다", async () => {
    responses.students = [{ data: studentRow, error: null }, { data: studentRow, error: null }];
    await students.updateStudent("5", { isActive: false, leftOn: "2026-11-10" });
    expect(has("students", "update", { is_active: false, left_on: "2026-11-10" })).toBe(true);
    await students.updateStudent("5", { isActive: true });
    expect(has("students", "update", { is_active: true, left_on: null })).toBe(true);
    await expect(students.updateStudent("5", { isActive: false, leftOn: "2026-13-40" })).rejects.toMatchObject({ statusCode: 400 });
  });
  test("빈 수정·없는 학생은 400·404", async () => {
    await expect(students.updateStudent("5", {})).rejects.toMatchObject({
      statusCode: 400,
    });
    responses.students = [{ data: null, error: null }];
    await expect(
      students.updateStudent("99", { name: "새 이름" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
  test("실장은 전체 학생을 검색하고 기본은 재원생만 조회한다", async () => {
    responses.students = [{ data: [studentRow], error: null }];
    const list = await students.listStudents(actor(["manager"]), { q: "가온" });
    expect(list).toHaveLength(1);
    expect(has("students", "eq", "is_active", true)).toBe(true);
    expect(has("students", "ilike", "name", "%가온%")).toBe(true);
    expect(client.from).not.toHaveBeenCalledWith("classes");
  });
  test("검색어의 % _ 문자는 이스케이프한다", async () => {
    await students.listStudents(actor(["manager"]), { q: "100%_" });
    expect(has("students", "ilike", "name", "%100\\%\\_%")).toBe(true);
  });
  test("status=all이면 퇴원생도 포함한다", async () => {
    await students.listStudents(actor(["manager"]), { status: "all" });
    expect(has("students", "eq", "is_active", true)).toBe(false);
  });
  test("선생은 본인이 담당하는 반의 학생만 조회한다", async () => {
    responses.teachers = [{ data: [{ id: 3 }], error: null }];
    responses.class_teachers = [{ data: [{ class_id: 1 }, { class_id: 2 }], error: null }];
    responses.enrollments = [
      {
        data: [{ student_id: 5 }, { student_id: 5 }, { student_id: 6 }],
        error: null,
      },
    ];
    responses.students = [{ data: [studentRow], error: null }];
    const me = actor(["teacher"]);
    await students.listStudents(me, {});
    expect(has("teachers", "eq", "profile_id", me.id)).toBe(true);
    expect(has("class_teachers", "in", "teacher_id", [3])).toBe(true);
    expect(has("enrollments", "in", "class_id", [1, 2])).toBe(true);
    expect(has("students", "in", "id", [5, 6])).toBe(true);
  });
  test("선생 계정이 선생님 행에 연결되어 있지 않거나 담당 반이 없으면 학생 테이블을 조회하지 않고 빈 목록을 받는다", async () => {
    responses.teachers = [{ data: [], error: null }];
    expect(await students.listStudents(actor(["teacher"]), {})).toEqual([]);
    expect(client.from).not.toHaveBeenCalledWith("students");
    expect(client.from).not.toHaveBeenCalledWith("class_teachers");
    calls = [];
    jest.mocked(client.from).mockClear();
    responses.teachers = [{ data: [{ id: 3 }], error: null }];
    responses.class_teachers = [{ data: [], error: null }];
    expect(await students.listStudents(actor(["teacher"]), {})).toEqual([]);
    expect(client.from).not.toHaveBeenCalledWith("students");
  });
  test("선생이 남의 반(classId)을 지정해도 담당 반 학생과의 교집합만 본다", async () => {
    responses.teachers = [{ data: [{ id: 3 }], error: null }];
    responses.class_teachers = [{ data: [{ class_id: 1 }], error: null }];
    responses.enrollments = [
      { data: [{ student_id: 5 }], error: null }, // 담당 반 소속
      { data: [{ student_id: 9 }], error: null }, // 요청한 반 소속
    ];
    expect(
      await students.listStudents(actor(["teacher"]), { classId: "7" }),
    ).toEqual([]);
    expect(client.from).not.toHaveBeenCalledWith("students");
  });
  test("선생은 담당 반이 아닌 학생의 상세를 404로 받는다", async () => {
    responses.teachers = [{ data: [{ id: 3 }], error: null }];
    responses.class_teachers = [{ data: [{ class_id: 1 }], error: null }];
    responses.enrollments = [{ data: [{ student_id: 6 }], error: null }];
    await expect(
      students.getStudent(actor(["teacher"]), "5"),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(client.from).not.toHaveBeenCalledWith("students");
  });
  test("원장·실장은 학생 상세를 바로 조회한다", async () => {
    responses.students = [{ data: studentRow, error: null }];
    expect(await students.getStudent(actor(["owner"]), "5")).toMatchObject({
      id: 5,
    });
  });
});

describe("반", () => {
  const classRow = { id: 1, name: "월/수 5:00 Library", days: "월/수", start_time: "5:00", room: "Library", created_at: "", updated_at: "" };
  test("선생은 본인 반만, 실장은 전체 반을 조회한다", async () => {
    const me = actor(["teacher"]);
    responses.teachers = [{ data: [{ id: 3 }], error: null }];
    responses.class_teachers = [{ data: [{ class_id: 1 }], error: null }, { data: [{ class_id: 1, teacher_id: 3 }], error: null }];
    responses.classes = [{ data: [classRow], error: null }];
    responses.teachers.push({ data: [{ id: 3, name: "선생A", title: "선생님" }], error: null });
    const mine = await classes.listClasses(me);
    expect(has("teachers", "eq", "profile_id", me.id)).toBe(true);
    expect(has("classes", "in", "id", [1])).toBe(true);
    expect(mine[0]).toMatchObject({ id: 1, days: "월/수", startTime: "5:00", room: "Library", teachers: [{ id: 3, name: "선생A", title: "선생님" }] });
    calls = [];
    jest.mocked(client.from).mockClear();
    await classes.listClasses(actor(["manager"]));
    expect(has("classes", "in", "id", [1])).toBe(false);
    expect(client.from).not.toHaveBeenCalledWith("teachers");
  });
  test("반 목록에는 내가 맡은 반인지(mine)가 함께 내려간다", async () => {
    const me = actor(["manager"]);
    responses.classes = [{ data: [classRow, { ...classRow, id: 2 }], error: null }];
    responses.class_teachers = [{ data: [{ class_id: 1, teacher_id: 3 }, { class_id: 2, teacher_id: 4 }], error: null }];
    responses.teachers = [{ data: [{ id: 3, name: "나", title: "실장님", profile_id: me.id }, { id: 4, name: "남", title: "선생님", profile_id: "other" }], error: null }];
    responses.enrollments = [{ data: [{ class_id: 1, student_id: 8 }, { class_id: 1, student_id: 9 }, { class_id: 1, student_id: 10 }], error: null }];
    responses.students = [{ data: [{ id: 8 }, { id: 9 }], error: null }]; // 10번은 퇴원생
    const list = await classes.listClasses(me);
    expect(list.map((c) => [c.id, c.mine, c.studentCount])).toEqual([[1, true, 2], [2, false, 0]]);
    expect(JSON.stringify(list)).not.toContain("profile");
  });
  test("담당 반이 없는 선생은 반 목록이 비어 있고 반 테이블을 조회하지 않는다", async () => {
    responses.teachers = [{ data: [], error: null }];
    expect(await classes.listClasses(actor(["teacher"]))).toEqual([]);
    expect(client.from).not.toHaveBeenCalledWith("classes");
  });
  test("생성은 요일을 정리하고 담당 선생님을 연결한다", async () => {
    responses.classes = [{ data: [], error: null }, { data: classRow, error: null }];
    await classes.createClass({ name: " 월/수 5:00 Library ", days: "수/월", startTime: "5:00", room: "Library", teacherIds: [3, 4, 3] });
    expect(has("classes", "insert", { name: "월/수 5:00 Library", days: "월/수", start_time: "5:00", room: "Library", position: 0 })).toBe(true);
    expect(has("class_teachers", "insert", [{ class_id: 1, teacher_id: 3 }, { class_id: 1, teacher_id: 4 }])).toBe(true);
  });
  test("수정은 담당 선생님 목록을 통째로 바꾼다", async () => {
    responses.classes = [{ data: classRow, error: null }];
    await classes.updateClass("1", { teacherIds: [] });
    expect(has("class_teachers", "delete")).toBe(true);
    expect(has("class_teachers", "insert", [])).toBe(false);
    expect(has("classes", "update", {})).toBe(false);
  });
  test("생성·수정 입력을 검증한다", async () => {
    for (const bad of [{ name: " " }, { name: "A", days: "mon" }, { name: "A", startTime: "5시" }, { name: "A", teacherIds: ["3"] }, { name: "A", teacherIds: [0] }, { name: "A", room: "x".repeat(41) }])
      await expect(classes.createClass(bad)).rejects.toMatchObject({ statusCode: 400 });
    await expect(classes.updateClass("1", {})).rejects.toMatchObject({
      statusCode: 400,
    });
    responses.classes = [{ data: null, error: null }];
    await expect(
      classes.updateClass("99", { room: "Library" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
  test("반 배정·해제는 시간표 자리 배정으로 넘긴다", async () => {
    await classes.assignStudent("1", "5");
    expect(placeInClass).toHaveBeenCalledWith(5, 1);
    await classes.unassignStudent("1", "5");
    expect(unplaceFromClass).toHaveBeenCalledWith(5, 1);
  });
});

describe("학생 수납 정보 노출 범위", () => {
  test("선생에게는 결제수단·청구서 번호를 내려보내지 않고 실장·원장에게는 내려보낸다", async () => {
    responses.teachers = [{ data: [{ id: 3 }], error: null }];
    responses.class_teachers = [{ data: [{ class_id: 1 }], error: null }];
    responses.enrollments = [{ data: [{ student_id: 5 }], error: null }];
    responses.students = [{ data: [studentRow], error: null }];
    const [seen] = await students.listStudents(actor(["teacher"]), {});
    expect(seen).not.toHaveProperty("payMethod");
    expect(seen).not.toHaveProperty("payTel");
    expect(seen).toMatchObject({ partner: "", level: "mid", attendDays: "월/수", family: [] }); // 제휴·가족·수준은 모두에게 보임
    responses.students = [{ data: [studentRow], error: null }];
    const [full] = await students.listStudents(actor(["manager"]), {});
    expect(full).toMatchObject({ payMethod: "결제선생", payTel: "010-0000-2000" });
    // 선생 + 실장을 겸하는 계정은 실장 권한이므로 볼 수 있다.
    responses.students = [{ data: studentRow, error: null }];
    expect(await students.getStudent(actor(["teacher", "manager"]), "5")).toHaveProperty("payTel");
  });
  test("등록 때 classId를 주면 반을 확인한 뒤 학생을 만들고 같은 반에 배정한다", async () => {
    responses.classes = [{ data: { id: 7 }, error: null }];
    responses.students = [{ data: studentRow, error: null }, { data: studentRow, error: null }];
    await students.createStudent({ name: "김가온", school: "가온초", grade: "초3", classId: 7 });
    expect(has("classes", "eq", "id", 7)).toBe(true);
    expect(placeInClass).toHaveBeenCalledWith(5, 7, undefined);
    // 없는 반이면 학생을 만들기 전에 400으로 거절한다.
    calls = [];
    jest.mocked(client.from).mockClear();
    responses.classes = [{ data: null, error: null }];
    await expect(
      students.createStudent({ name: "김가온", school: "가온초", grade: "초3", classId: 99 }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(client.from).not.toHaveBeenCalledWith("students");
  });
});

describe("선생님", () => {
  const row = { id: 3, name: "선생A", title: "선생님", profile_id: "22222222-2222-4222-8222-222222222222", is_active: true, created_at: "", updated_at: "" };
  test("선생은 이름·호칭만 보고 계정 연결(profileId)은 실장·원장에게만 보인다", async () => {
    responses.teachers = [{ data: [row], error: null }];
    const [asTeacher] = await teachers.listTeachers(actor(["teacher"]));
    expect(asTeacher).toEqual({ id: 3, name: "선생A", title: "선생님", isActive: true });
    responses.teachers = [{ data: [row], error: null }];
    const [asManager] = await teachers.listTeachers(actor(["manager"]));
    expect(asManager).toHaveProperty("profileId", row.profile_id);
  });
  test("생성은 이름을 검증하고 호칭은 세 가지만 허용한다", async () => {
    responses.teachers = [{ data: row, error: null }];
    await teachers.createTeacher({ name: " 선생A ", title: "실장님" });
    expect(has("teachers", "insert", { name: "선생A", title: "실장님" })).toBe(true);
    for (const bad of [{ name: " " }, { name: "가", title: "사장님" }])
      await expect(teachers.createTeacher(bad)).rejects.toMatchObject({ statusCode: 400 });
  });
  test("로그인 계정 연결은 원장만 바꿀 수 있다", async () => {
    await expect(
      teachers.updateTeacher(actor(["manager"]), "3", { profileId: row.profile_id }),
    ).rejects.toMatchObject({ statusCode: 403 });
    responses.teachers = [{ data: row, error: null }];
    await teachers.updateTeacher(actor(["owner"]), "3", { profileId: null, isActive: false });
    expect(has("teachers", "update", { is_active: false, profile_id: null })).toBe(true);
    await expect(
      teachers.updateTeacher(actor(["owner"]), "3", { profileId: "not-a-uuid" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(teachers.updateTeacher(actor(["manager"]), "3", {})).rejects.toMatchObject({ statusCode: 400 });
    responses.teachers = [{ data: null, error: null }];
    await expect(
      teachers.updateTeacher(actor(["manager"]), "99", { name: "새 이름" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("사용자·역할", () => {
  const profileRow = {
    id: "22222222-2222-4222-8222-222222222222",
    email: "t@example.test",
    name: "선생님",
    roles: ["teacher"],
    is_active: true,
    created_at: "",
    updated_at: "",
  };
  test("프로필 수정으로 역할·활성 상태를 바꿀 수 없다", async () => {
    responses.profiles = [{ data: profileRow, error: null }];
    await users.updateProfile(profileRow.id, {
      name: "변경",
      roles: ["owner"],
      is_active: false,
    });
    expect(has("profiles", "update", { name: "변경" })).toBe(true);
  });
  test("역할 변경은 RPC로 처리하고 잘못된 역할은 거절한다", async () => {
    client.rpc.mockResolvedValue({ data: [profileRow], error: null });
    const result = await users.changeRoles(profileRow.id, {
      roles: ["teacher", "manager"],
    });
    expect(client.rpc).toHaveBeenCalledWith("set_acadesk_user_roles", {
      p_user_id: profileRow.id,
      p_roles: ["teacher", "manager"],
    });
    expect(result.roles).toEqual(["teacher"]);
    for (const roles of [["admin"], "owner", undefined, ["owner", "owner", "manager", "teacher"]])
      await expect(
        users.changeRoles(profileRow.id, { roles }),
      ).rejects.toMatchObject({ statusCode: 400 });
  });
  test("마지막 원장 변경은 409, 없는 사용자는 404", async () => {
    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "LAST_OWNER", code: "P0001" },
    });
    await expect(
      users.changeRoles(profileRow.id, { roles: ["teacher"] }),
    ).rejects.toMatchObject({ statusCode: 409 });
    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "USER_NOT_FOUND", code: "P0001" },
    });
    await expect(users.deactivateAccount(profileRow.id)).rejects.toMatchObject({
      statusCode: 404,
    });
  });
  test("직원 계정 생성: Auth 계정을 만들고 역할을 부여한다", async () => {
    client.auth.admin.createUser.mockResolvedValue({
      data: { user: { id: profileRow.id } },
      error: null,
    });
    client.rpc.mockResolvedValue({ data: [profileRow], error: null });
    await users.createStaff({
      email: " T@Example.test ",
      password: "password-123",
      name: "선생님",
      roles: ["teacher"],
    });
    expect(client.auth.admin.createUser).toHaveBeenCalledWith({
      email: "t@example.test",
      password: "password-123",
      email_confirm: true,
      user_metadata: { name: "선생님" },
    });
    expect(client.rpc).toHaveBeenCalledWith("set_acadesk_user_roles", {
      p_user_id: profileRow.id,
      p_roles: ["teacher"],
    });
  });
  test("직원 계정 생성: 약한 비밀번호·중복 이메일을 구별한다", async () => {
    await expect(
      users.createStaff({ email: "a@b.co", password: "short", name: "가" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      users.createStaff({ email: "bad", password: "password-123", name: "가" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(client.auth.admin.createUser).not.toHaveBeenCalled();
    client.auth.admin.createUser.mockResolvedValue({
      data: { user: null },
      error: { status: 422 },
    });
    await expect(
      users.createStaff({ email: "a@b.co", password: "password-123", name: "가" }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("시험 일정(학기·종류별 이력)", () => {
  const examRow = {
    id: 3, school: "별빛중", grade: "중1", academic_year: 2026, semester: 2, exam_kind: "기말",
    start_date: "2026-12-07", end_date: "2026-12-09", english_date: "2026-12-08", range_text: "5과",
    created_at: "", updated_at: "2026-11-01",
  };
  const base = { school: " 별빛중 ", grade: "중1", academicYear: 2026, semester: 2, examKind: "기말", startDate: "2026-12-07", endDate: "2026-12-09" };
  test("생성은 학년도·학기·종류와 날짜를 검증해 그대로 저장한다", async () => {
    responses.exam_schedules = [{ data: examRow, error: null }];
    const result = await exams.createExam({ ...base, englishDate: "2026-12-08", rangeText: " 5과 ", id: 9 });
    expect(has("exam_schedules", "insert", {
      school: "별빛중", grade: "중1", academic_year: 2026, semester: 2, exam_kind: "기말",
      start_date: "2026-12-07", end_date: "2026-12-09", english_date: "2026-12-08", range_text: "5과", range_mock: "", range_sub: "",
    })).toBe(true);
    expect(result).toMatchObject({ id: 3, academicYear: 2026, semester: 2, examKind: "기말", englishDate: "2026-12-08" });
  });
  test("시험범위는 교과서·모의고사·부교재로 나눠 저장한다", async () => {
    responses.exam_schedules = [{ data: examRow, error: null }];
    await exams.createExam({ ...base, rangeText: "3~4과", rangeMock: " 2025년 9월 ", rangeSub: "올림포스 1~3강" });
    expect(has("exam_schedules", "insert", {
      school: "별빛중", grade: "중1", academic_year: 2026, semester: 2, exam_kind: "기말", start_date: "2026-12-07", end_date: "2026-12-09", english_date: null,
      range_text: "3~4과", range_mock: "2025년 9월", range_sub: "올림포스 1~3강",
    })).toBe(true);
  });
  test.each([
    { examKind: "모의고사" }, { semester: 3 }, { semester: "1" }, { academicYear: 1999 }, { grade: "중4" },
    { startDate: "2026-02-30" }, { startDate: "12/07" }, { endDate: "2026-12-06" }, // 끝이 시작보다 앞
    { endDate: "2027-02-01" }, // 31일 초과
    { englishDate: "2026-12-20" }, // 기간 밖
  ])("생성 입력 %j는 400이고 DB를 부르지 않는다", async (bad) => {
    await expect(exams.createExam({ ...base, ...bad })).rejects.toMatchObject({ statusCode: 400 });
    expect(client.from).not.toHaveBeenCalled();
  });
  test("수정은 기존 값과 합쳐서 날짜 관계를 확인한다", async () => {
    responses.exam_schedules = [{ data: examRow, error: null }, { data: { ...examRow, end_date: "2026-12-11" }, error: null }];
    await exams.updateExam("3", { endDate: "2026-12-11" });
    expect(ops("exam_schedules").some(([n, a]) => n === "update" && (a[0] as { end_date: string }).end_date === "2026-12-11"
      && (a[0] as { start_date: string }).start_date === "2026-12-07")).toBe(true);
    responses.exam_schedules = [{ data: examRow, error: null }];
    await expect(exams.updateExam("3", { startDate: "2026-12-10" })).rejects.toMatchObject({ statusCode: 400 }); // 끝일(12-09)보다 뒤
    responses.exam_schedules = [{ data: null, error: null }];
    await expect(exams.updateExam("3", { rangeText: "x" })).rejects.toMatchObject({ statusCode: 404 });
  });
  test("같은 학교·학년·학기·종류가 이미 있으면 409", async () => {
    responses.exam_schedules = [{ data: null, error: { code: "23505", message: "dup" } }];
    await expect(exams.createExam(base)).rejects.toMatchObject({ statusCode: 409 });
  });
  test("목록은 쿼리로 좁히고, 이상한 값은 400", async () => {
    responses.exam_schedules = [{ data: [examRow], error: null }];
    const list = await exams.listExams({ year: "2026", semester: "2", kind: "기말" });
    expect(list).toHaveLength(1);
    expect(has("exam_schedules", "eq", "academic_year", 2026)).toBe(true);
    expect(has("exam_schedules", "eq", "exam_kind", "기말")).toBe(true);
    await expect(exams.listExams({ year: "abc" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(exams.listExams({ kind: "모의" })).rejects.toMatchObject({ statusCode: 400 });
  });
  test("삭제: 없으면 404", async () => {
    responses.exam_schedules = [{ data: [], error: null }];
    await expect(exams.deleteExam("3")).rejects.toMatchObject({ statusCode: 404 });
    responses.exam_schedules = [{ data: [{ id: 3 }], error: null }];
    await expect(exams.deleteExam("3")).resolves.toBeUndefined();
  });
  test("학기 복사: 날짜를 옮겨 새 학기로 만들고 이미 있는 건 건너뛴다", async () => {
    responses.exam_schedules = [
      { data: [examRow, { ...examRow, id: 4, grade: "중2", english_date: null }], error: null },
      { data: [{ id: 10 }], error: null },
    ];
    const result = await exams.copyTerm({
      from: { academicYear: 2026, semester: 2, examKind: "기말" },
      to: { academicYear: 2027, semester: 1, examKind: "중간" },
      shiftDays: 140,
    });
    expect(result).toEqual({ copied: 1, skipped: 1 });
    const upsert = ops("exam_schedules").find(([n]) => n === "upsert")!;
    expect((upsert[1][0] as { start_date: string }[])[0]).toMatchObject({
      academic_year: 2027, semester: 1, exam_kind: "중간", start_date: "2027-04-26", end_date: "2027-04-28", range_text: "",
    });
    await expect(exams.copyTerm({ from: { academicYear: 2026, semester: 2, examKind: "기말" }, to: { academicYear: 2026, semester: 2, examKind: "기말" } }))
      .rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("월별 학생 스냅샷", () => {
  const row = (month: string) => ({
    month, taken_at: "2026-11-15T00:00:00Z", taken_by: actor(["manager"]).id, source: "manual",
    student_count: 2, students: [{ id: 1 }, { id: 2 }],
  });
  test("달(月)은 한국 시간 기준으로 센다", () => {
    expect(snapshots.currentMonth(new Date("2026-10-31T15:30:00Z"))).toBe("2026-11");
    expect(snapshots.currentMonth(new Date("2026-11-30T14:59:00Z"))).toBe("2026-11");
  });
  test("저장은 DB 함수에 맡기고 저장한 사람 이름을 붙여 돌려준다", async () => {
    client.rpc.mockResolvedValue({ data: [row("2026-11")], error: null });
    responses.profiles = [{ data: [{ id: actor(["manager"]).id, name: "실장" }], error: null }];
    const result = await snapshots.takeSnapshot(actor(["manager"]));
    expect(client.rpc).toHaveBeenCalledWith("take_acadesk_snapshot", { p_user_id: actor(["manager"]).id, p_source: "manual" });
    expect(result).toEqual({ month: "2026-11", takenAt: "2026-11-15T00:00:00Z", takenBy: "실장", source: "manual", studentCount: 2 });
    expect(result).not.toHaveProperty("students"); // 목록·요약에는 명단을 싣지 않는다
  });
  test("목록: 이번 달 스냅샷이 없으면 자동으로 하나 만든 뒤 다시 읽는다", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-11-15T03:00:00Z"));
    try {
      client.rpc.mockResolvedValue({ data: [{ ...row("2026-11"), source: "auto" }], error: null });
      responses.student_snapshots = [
        { data: [row("2026-10")], error: null },
        { data: [{ ...row("2026-11"), source: "auto" }, row("2026-10")], error: null },
      ];
      const list = await snapshots.listSnapshots(actor(["manager"]));
      expect(client.rpc).toHaveBeenCalledWith("take_acadesk_snapshot", expect.objectContaining({ p_source: "auto" }));
      expect(list.map((r) => r.month)).toEqual(["2026-11", "2026-10"]);
    } finally { jest.useRealTimers(); }
  });
  test("목록: 이번 달 스냅샷이 이미 있으면 새로 만들지 않는다", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-11-15T03:00:00Z"));
    try {
      responses.student_snapshots = [{ data: [row("2026-11")], error: null }];
      await snapshots.listSnapshots(actor(["manager"]));
      expect(client.rpc).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });
  test("한 달 조회: 형식이 틀리면 400, 없으면 404, 있으면 명단 포함", async () => {
    await expect(snapshots.getSnapshot("2026-13")).rejects.toMatchObject({ statusCode: 400 });
    await expect(snapshots.getSnapshot("2026-1")).rejects.toMatchObject({ statusCode: 400 });
    responses.student_snapshots = [{ data: null, error: null }];
    await expect(snapshots.getSnapshot("2026-10")).rejects.toMatchObject({ statusCode: 404 });
    responses.student_snapshots = [{ data: row("2026-10"), error: null }];
    responses.profiles = [{ data: [], error: null }];
    expect(await snapshots.getSnapshot("2026-10")).toMatchObject({ month: "2026-10", studentCount: 2, students: [{ id: 1 }, { id: 2 }] });
  });
});

describe("교재", () => {
  const bookRow = {
    id: 7, name: "특급기출", kind: "정규발행교재", source: "특급기출", publisher: "", type: "기출·예상", level: "", grade: null,
    range_text: "", year: null, month: null, paper_count: 8, has_pdf: false, memo: "", price: 25000, units: [] as number[], locations: [] as string[], location_note: "", series: "", term: null,
    is_active: true, created_at: "", updated_at: "2026-12-01",
  };
  test("정규발행교재 등록은 허용한 필드만 저장하고 같은 이름이 없는지 먼저 본다", async () => {
    responses.books = [{ data: null, error: null }, { data: bookRow, error: null }];
    const result = await books.createBook({ id: 99, kind: "정규발행교재", name: " 특급기출 ", source: "특급기출", type: "기출·예상", price: 25000, paperCount: 8, hasPdf: false, isActive: false });
    expect(has("books", "eq", "name", "특급기출")).toBe(true);
    expect(has("books", "insert", { kind: "정규발행교재", name: "특급기출", source: "특급기출", type: "기출·예상", paper_count: 8, has_pdf: false, price: 25000, is_active: true })).toBe(true);
    expect(result).toMatchObject({ id: 7, paperCount: 8, price: 25000, grade: 0 });
  });
  test("자료 보관 위치는 정해진 3곳만 받고 중복을 없애 정해진 순서로 저장하며 응답에도 내려간다", async () => {
    responses.books = [{ data: null, error: null }, { data: { ...bookRow, locations: ["마이박스 공유", "로컬 하드"], location_note: "영어/족보닷컴" }, error: null }];
    const result = await books.createBook({ kind: "정규발행교재", name: "족보", locations: ["로컬 하드", "마이박스 공유", "로컬 하드"], locationNote: " 영어/족보닷컴 " });
    expect(has("books", "insert", { kind: "정규발행교재", name: "족보", locations: ["마이박스 공유", "로컬 하드"], location_note: "영어/족보닷컴", is_active: true })).toBe(true);
    expect(result).toMatchObject({ locations: ["마이박스 공유", "로컬 하드"], locationNote: "영어/족보닷컴" });
    for (const bad of [{ locations: ["USB"] }, { locations: "로컬 하드" }, { locationNote: "가".repeat(301) }]) {
      calls = [];
      client.from.mockClear();
      await expect(books.createBook({ kind: "정규발행교재", name: "책", ...bad })).rejects.toMatchObject({ statusCode: 400 });
      expect(client.from).not.toHaveBeenCalled();
    }
  });
  test("과(강) 번호는 1~99 정수만 받아 중복을 없애고 오름차순으로 저장한다", async () => {
    responses.books = [{ data: null, error: null }, { data: { ...bookRow, units: [1, 2, 5] }, error: null }];
    const result = await books.createBook({ kind: "정규발행교재", name: "과 교재", units: [5, 1, 2, 1] });
    expect(has("books", "insert", { kind: "정규발행교재", name: "과 교재", units: [1, 2, 5], is_active: true })).toBe(true);
    expect(result.units).toEqual([1, 2, 5]);
    for (const bad of [{ units: [0] }, { units: [100] }, { units: "1" }, { units: [1.5] }]) {
      calls = [];
      client.from.mockClear();
      await expect(books.createBook({ kind: "정규발행교재", name: "책", ...bad })).rejects.toMatchObject({ statusCode: 400 });
      expect(client.from).not.toHaveBeenCalled();
    }
  });
  test("사이트교재 이름은 범위가 없으면 종류로 만들고, 이름을 직접 지은 교재(출판사 없음)는 수정해도 이름을 다시 만들지 않는다", async () => {
    responses.books = [{ data: null, error: null }, { data: { ...bookRow, id: 9 }, error: null }];
    await books.createBook({ kind: "사이트교재", source: "우주거미", level: "고등", grade: 2, publisher: "모의고사", year: 2026, month: 9, type: "변형문제" });
    expect((ops("books").find(([n]) => n === "insert")![1][0] as { name: string }).name).toBe("우주거미 고2 모의고사 2026년 9월 변형문제");
    calls = [];
    const custom = { ...bookRow, id: 10, kind: "사이트교재", name: "백발백중", publisher: "", source: "", type: "변형문제" };
    responses.books = [{ data: custom, error: null }, { data: custom, error: null }];
    await books.updateBook("10", { type: "분석지", units: [1] });
    expect(ops("books").some(([n, a]) => n === "update" && "name" in (a[0] as object))).toBe(false);
  });
  test("사이트교재 이름은 사이트·학년·출판사·시행 연월·범위로 자동으로 만든다", async () => {
    responses.books = [{ data: null, error: null }, { data: { ...bookRow, id: 8 }, error: null }];
    await books.createBook({ kind: "사이트교재", source: "위메북", level: "고등", grade: 1, publisher: "모의고사", year: 2025, month: 9, range: "변형문제", type: "변형문제" });
    const insert = ops("books").find(([n]) => n === "insert")![1][0] as { name: string; grade: number; range_text: string };
    expect(insert.name).toBe("위메북 고1 모의고사 2025년 9월 변형문제");
    expect(insert.grade).toBe(1);
  });
  test("같은 이름이 있으면 409, 보관된 교재면 되살리고, 사이트교재에 출판사·사이트·범위가 없으면 400", async () => {
    responses.books = [{ data: bookRow, error: null }];
    await expect(books.createBook({ kind: "정규발행교재", name: "특급기출" })).rejects.toMatchObject({ statusCode: 409 });
    responses.books = [{ data: { ...bookRow, is_active: false }, error: null }, { data: bookRow, error: null }];
    await books.createBook({ kind: "정규발행교재", name: "특급기출", price: 26000 });
    expect(ops("books").some(([n, a]) => n === "update" && (a[0] as { is_active: boolean; price: number }).is_active === true && (a[0] as { price: number }).price === 26000)).toBe(true);
    calls = [];
    client.from.mockClear();
    await expect(books.createBook({ kind: "사이트교재", source: "위메북", level: "중등", grade: 1 })).rejects.toMatchObject({ statusCode: 400 });
    expect(client.from).toHaveBeenCalledTimes(0);
  });
  test.each([
    undefined, {}, { kind: "정규발행교재" }, { kind: "기타", name: "책" }, { kind: "정규발행교재", name: "책", price: -1 },
    { kind: "정규발행교재", name: "책", level: "대학" }, { kind: "정규발행교재", name: "책", grade: 7 }, { kind: "정규발행교재", name: "책", term: 3 },
    { kind: "정규발행교재", name: "책", year: 2025 , month: null }, { kind: "정규발행교재", name: "책", month: 13 },
    { kind: "정규발행교재", name: "책", paperCount: -1 }, { kind: "정규발행교재", name: "책", hasPdf: "yes" },
  ])("잘못된 등록 입력 %j는 400이고 DB를 부르지 않는다", async (bad) => {
    await expect(books.createBook(bad)).rejects.toMatchObject({ statusCode: 400 });
    expect(client.from).not.toHaveBeenCalled();
  });
  test("수정: 사이트교재의 구성 요소를 바꾸면 이름도 다시 만들고, 이름이 겹치면 409", async () => {
    const site = { ...bookRow, id: 8, kind: "사이트교재", name: "위메북 고1 모의고사 2025년 9월 변형문제", source: "위메북", publisher: "모의고사", level: "고등", grade: 1, year: 2025, month: 9, range_text: "변형문제" };
    responses.books = [{ data: site, error: null }, { data: null, error: null }, { data: { ...site, name: "위메북 고1 모의고사 2025년 9월 분석지" }, error: null }];
    const result = await books.updateBook("8", { range: "분석지" });
    expect(has("books", "update", { range_text: "분석지", name: "위메북 고1 모의고사 2025년 9월 분석지" })).toBe(true);
    expect(result.name).toContain("분석지");
    calls = [];
    responses.books = [{ data: site, error: null }, { data: { ...bookRow, id: 9 }, error: null }];
    await expect(books.updateBook("8", { range: "분석지" })).rejects.toMatchObject({ statusCode: 409 });
    responses.books = [{ data: null, error: null }];
    await expect(books.updateBook("8", { memo: "x" })).rejects.toMatchObject({ statusCode: 404 });
    await expect(books.updateBook("8", {})).rejects.toMatchObject({ statusCode: 400 });
  });
  test("삭제는 보관(is_active=false)이고 없으면 404", async () => {
    responses.books = [{ data: { id: 7 }, error: null }];
    await books.deleteBook("7");
    expect(has("books", "update", { is_active: false })).toBe(true);
    expect(ops("books").some(([n]) => n === "delete")).toBe(false);
    responses.books = [{ data: null, error: null }];
    await expect(books.deleteBook("7")).rejects.toMatchObject({ statusCode: 404 });
  });
  test("가격은 선생 응답에서 빠지고 목록은 보관된 교재를 제외한다", async () => {
    responses.books = [{ data: [bookRow], error: null }];
    const forTeacher = await books.listBooks(actor(["teacher"]), {});
    expect(forTeacher[0]).not.toHaveProperty("price");
    expect(has("books", "eq", "is_active", true)).toBe(true);
    responses.books = [{ data: [bookRow], error: null }];
    expect((await books.listBooks(actor(["manager"]), { kind: "정규발행교재" }))[0]).toMatchObject({ price: 25000 });
    await expect(books.listBooks(actor(["manager"]), { kind: "기타" })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("배부(일반 교재·내신 명단)", () => {
  const stu = { ...studentRow, id: 5, grade: "중1" };
  const series = { id: 21, name: "내신콘서트 중1 2학기 통합본", series: "내신콘서트", type: "문법", kind: "정규발행교재", source: "내신콘서트", publisher: "" };
  test("내신 명단 추가: 시리즈 이름 + 학생 학년 + 시험 학기로 통합본을 찾아 학기별로 저장한다", async () => {
    responses.students = [{ data: stu, error: null }];
    responses.books = [{ data: null, error: null }, { data: [series], error: null }];
    responses.handouts = [{ data: null, error: null }, { data: null, error: null }];
    const result = await handouts.addExamBook(actor(["manager"]), { studentId: 5, term: "2026-2-기말", category: "문법", bookName: "내신콘서트" });
    expect(has("books", "eq", "series", "내신콘서트")).toBe(true);
    expect(has("books", "eq", "grade", 1)).toBe(true);
    expect(has("books", "eq", "term", 2)).toBe(true);
    expect(has("handouts", "insert", { student_id: 5, book_id: 21, context: "exam", term_key: "2026-2-기말", category: "문법", range_kind: "교과서", done: false, done_at: null })).toBe(true);
    expect(result).toMatchObject({ label: "내신콘서트", done: false, rangeKind: "교과서" });
  });
  test("내신 명단 추가: 모의고사·부교재 구분을 함께 저장하고, 알 수 없는 구분은 400", async () => {
    responses.students = [{ data: stu, error: null }];
    responses.books = [{ data: null, error: null }, { data: [series], error: null }];
    responses.handouts = [{ data: null, error: null }, { data: null, error: null }];
    const result = await handouts.addExamBook(actor(["manager"]), { studentId: 5, term: "2026-2-기말", category: "문법", bookName: "내신콘서트", rangeKind: "모의고사" });
    expect(has("handouts", "insert", { student_id: 5, book_id: 21, context: "exam", term_key: "2026-2-기말", category: "문법", range_kind: "모의고사", done: false, done_at: null })).toBe(true);
    expect(result).toMatchObject({ rangeKind: "모의고사" });
    responses.students = [{ data: stu, error: null }];
    await expect(handouts.addExamBook(actor(["manager"]), { studentId: 5, term: "2026-2-기말", category: "문법", bookName: "내신콘서트", rangeKind: "숙제" })).rejects.toMatchObject({ statusCode: 400 });
  });
  test("내신 줄의 구분(교과서·모의고사·부교재)만 따로 바꿀 수 있고, 바꿀 값이 없으면 400", async () => {
    responses.students = [{ data: stu, error: null }];
    responses.handouts = [{ data: { student_id: 5 }, error: null }];
    await handouts.setExamDone(actor(["manager"]), { studentId: 5, bookId: 21, term: "2026-2-기말", rangeKind: "부교재" });
    expect(has("handouts", "update", { range_kind: "부교재" })).toBe(true);
    await expect(handouts.setExamDone(actor(["manager"]), { studentId: 5, bookId: 21, term: "2026-2-기말" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(handouts.setExamDone(actor(["manager"]), { studentId: 5, bookId: 21, term: "2026-2-기말", rangeKind: "x" })).rejects.toMatchObject({ statusCode: 400 });
  });
  test("목록에 없는 이름은 교재로 새로 등록하고, 이미 있는 칸이면 409", async () => {
    responses.students = [{ data: stu, error: null }];
    responses.books = [{ data: null, error: null }, { data: [], error: null }, { data: { ...series, id: 30, name: "새 문제집" }, error: null }];
    responses.handouts = [{ data: null, error: null }, { data: null, error: null }];
    await handouts.addExamBook(actor(["manager"]), { studentId: 5, term: "2026-2-기말", category: "문법", bookName: "새 문제집" });
    expect(ops("books").some(([n, a]) => n === "insert" && (a[0] as { memo: string; grade: number; level: string }).memo === "내신 명단에서 추가" && (a[0] as { grade: number }).grade === 1 && (a[0] as { level: string }).level === "중등")).toBe(true);
    responses.students = [{ data: stu, error: null }];
    responses.books = [{ data: series, error: null }];
    responses.handouts = [{ data: { book_id: 21 }, error: null }];
    await expect(handouts.addExamBook(actor(["manager"]), { studentId: 5, term: "2026-2-기말", category: "문법", bookId: 21 })).rejects.toMatchObject({ statusCode: 409 });
  });
  test.each([
    { studentId: 5, term: "2026-2-기말", category: "문법" }, // 교재 없음
    { studentId: 5, term: "2026-기말", category: "문법", bookId: 1 },
    { studentId: 5, term: "2026-3-기말", category: "문법", bookId: 1 },
    { studentId: 5, term: "2026-2-기말", bookId: 1 }, // 유형 없음
    { studentId: "5", term: "2026-2-기말", category: "문법", bookId: 1 },
    { studentId: 5, term: "2026-2-기말", category: "문법", bookId: 0 },
  ])("내신 명단 추가 입력 %j는 400", async (bad) => {
    await expect(handouts.addExamBook(actor(["manager"]), bad)).rejects.toMatchObject({ statusCode: 400 });
    expect(ops("handouts").some(([n]) => n === "insert")).toBe(false);
  });
  test("선생은 맡은 반 학생만 고칠 수 있다", async () => {
    responses.teachers = [{ data: [{ id: 1 }], error: null }];
    responses.class_teachers = [{ data: [{ class_id: 2 }], error: null }];
    responses.enrollments = [{ data: [{ student_id: 9 }], error: null }];
    await expect(handouts.addExamBook(actor(["teacher"]), { studentId: 5, term: "2026-2-기말", category: "문법", bookId: 1 })).rejects.toMatchObject({ statusCode: 404 });
    expect(ops("handouts")).toHaveLength(0);
  });
  test("받음 표시·삭제는 학기까지 맞는 한 줄만 바꾼다", async () => {
    responses.students = [{ data: stu, error: null }];
    responses.handouts = [{ data: { student_id: 5 }, error: null }];
    await handouts.setExamDone(actor(["manager"]), { studentId: 5, bookId: 21, term: "2026-2-기말", done: true });
    expect(has("handouts", "eq", "term_key", "2026-2-기말")).toBe(true);
    expect(has("handouts", "eq", "context", "exam")).toBe(true);
    responses.students = [{ data: stu, error: null }];
    responses.handouts = [{ data: null, error: null }];
    await expect(handouts.setExamDone(actor(["manager"]), { studentId: 5, bookId: 21, term: "2026-2-기말", done: true })).rejects.toMatchObject({ statusCode: 404 });
    await expect(handouts.setExamDone(actor(["manager"]), { studentId: 5, bookId: 21, term: "2026-2-기말", done: "예" })).rejects.toMatchObject({ statusCode: 400 });
    responses.students = [{ data: stu, error: null }];
    await handouts.removeExamBook(actor(["manager"]), { studentId: "5", bookId: "21", term: "2026-2-기말" });
    expect(ops("handouts").some(([n]) => n === "delete")).toBe(true);
    await expect(handouts.removeExamBook(actor(["manager"]), { studentId: "5", term: "2026-2-기말" })).rejects.toMatchObject({ statusCode: 400 });
  });
  test("내신 명단 조회: 학기를 안 주면 가장 최근 학기, 칸에는 시리즈 이름이 적힌다", async () => {
    responses.handouts = [
      { data: [{ term_key: "2026-2-중간" }, { term_key: "2026-2-기말" }, { term_key: "2026-2-기말" }], error: null },
      { data: [{ student_id: 5, book_id: 21, category: "문법", done: true, term_key: "2026-2-중간" }], error: null },
    ];
    responses.students = [{ data: [{ id: 5, name: "김가온", school: "가온중", grade: "중1", is_active: true, level: "hi" }], error: null }];
    responses.books = [{ data: [series], error: null }];
    const result = await handouts.listExam(actor(["manager"]), {});
    expect(result.term).toBe("2026-2-기말"); // 같은 학기에서는 기말이 중간보다 최근
    expect(result.terms).toEqual(["2026-2-기말", "2026-2-중간"]);
    expect(result.rows[0]).toMatchObject({ studentId: 5, name: "김가온", level: "hi", label: "내신콘서트", category: "문법", done: true });
    await expect(handouts.listExam(actor(["manager"]), { term: "지난학기" })).rejects.toMatchObject({ statusCode: 400 });
  });
  test("일반 교재 배부: 고른 학생에게 교재를 주되, 이미 받은 표시는 덮어쓰지 않는다", async () => {
    responses.students = [{ data: [{ id: 5 }, { id: 6 }], error: null }];
    responses.books = [{ data: series, error: null }];
    const r = await handouts.assignRegular(actor(["manager"]), { bookId: 21, studentIds: [5, 6] });
    expect(r.count).toBe(2);
    const upsert = ops("handouts").find(([n]) => n === "upsert")!;
    expect((upsert[1][0] as { student_id: number; context: string; term_key: string; done: boolean }[]).map((x) => [x.student_id, x.context, x.term_key, x.done])).toEqual([[5, "regular", "", false], [6, "regular", "", false]]);
    expect(upsert[1][1]).toEqual({ onConflict: "student_id,book_id,context,term_key", ignoreDuplicates: true });
    // 없는 학생·퇴원생이 섞여 있으면 404, 빈 목록은 400
    responses.students = [{ data: [{ id: 5 }], error: null }];
    await expect(handouts.assignRegular(actor(["manager"]), { bookId: 21, studentIds: [5, 99] })).rejects.toMatchObject({ statusCode: 404 });
    await expect(handouts.assignRegular(actor(["manager"]), { bookId: 21, studentIds: [] })).rejects.toMatchObject({ statusCode: 400 });
  });
  test("일반 교재 받음 표시: 일반(regular) 배부만 바꾸고 done_at을 함께 기록한다", async () => {
    responses.students = [{ data: [{ id: 5 }, { id: 6 }], error: null }];
    await handouts.setRegularDone(actor(["manager"]), { bookId: 21, studentIds: [5, 6], done: true });
    const patch = ops("handouts").find(([n]) => n === "update")![1][0] as { done: boolean; done_at: string | null };
    expect(patch.done).toBe(true);
    expect(patch.done_at).toBeTruthy();
    expect(has("handouts", "eq", "context", "regular")).toBe(true);
    expect(has("handouts", "eq", "book_id", 21)).toBe(true);
    expect(has("handouts", "in", "student_id", [5, 6])).toBe(true);
    calls = [];
    responses.students = [{ data: [{ id: 5 }], error: null }];
    await handouts.setRegularDone(actor(["manager"]), { bookId: 21, studentIds: [5], done: false });
    expect((ops("handouts").find(([n]) => n === "update")![1][0] as { done_at: string | null }).done_at).toBeNull();
    await expect(handouts.setRegularDone(actor(["manager"]), { bookId: 21, studentIds: [5], done: "예" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(handouts.setRegularDone(actor(["manager"]), { studentIds: [5], done: true })).rejects.toMatchObject({ statusCode: 400 });
  });
  test("일반 교재 배부 목록: 재원생과 학생별 교재·받음 표시, 교재 정보는 한 번만", async () => {
    responses.students = [{ data: [{ id: 5, name: "김가온", school: "가온초", grade: "초3", level: "mid" }], error: null }];
    responses.handouts = [{ data: [{ student_id: 5, book_id: 21, done: true }, { student_id: 5, book_id: 22, done: false }], error: null }];
    responses.books = [{ data: [series, { ...series, id: 22, name: "다른 책", series: "" }], error: null }];
    const r = await handouts.listRegular(actor(["manager"]));
    expect(r.students.map((x) => x.id)).toEqual([5]);
    expect(r.items).toEqual([{ studentId: 5, bookId: 21, done: true }, { studentId: 5, bookId: 22, done: false }]);
    expect(r.books.map((b) => b.id)).toEqual([21, 22]);
    expect(has("students", "eq", "is_active", true)).toBe(true);
  });
  test("일반 교재 빼기: 그 학생·그 교재의 일반 배부만 지운다", async () => {
    responses.students = [{ data: studentRow, error: null }];
    await handouts.removeRegular(actor(["manager"]), { studentId: "5", bookId: "21" });
    expect(ops("handouts").some(([n]) => n === "delete")).toBe(true);
    expect(has("handouts", "eq", "context", "regular")).toBe(true);
    expect(has("handouts", "eq", "student_id", 5)).toBe(true);
    await expect(handouts.removeRegular(actor(["manager"]), { studentId: "5" })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("로그인된 기기(세션)", () => {
  const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
  test("Bearer 토큰의 session_id를 읽고, 형식이 틀리면 null", () => {
    expect(sessions.sessionIdOf(`Bearer ${jwt({ session_id: "11111111-1111-4111-8111-111111111111" })}`)).toBe("11111111-1111-4111-8111-111111111111");
    expect(sessions.sessionIdOf(`Bearer ${jwt({ sub: "x" })}`)).toBeNull();
    expect(sessions.sessionIdOf("Bearer abc")).toBeNull();
    expect(sessions.sessionIdOf("Bearer a.!!!.c")).toBeNull();
    expect(sessions.sessionIdOf(undefined)).toBeNull();
  });
  test("목록은 기기 정보를 풀어 주고 지금 기기를 표시한다", async () => {
    const row = { id: "11111111-1111-4111-8111-111111111111", user_agent: "UA", ip: "1.2.3.4", created_at: "2026-12-01T00:00:00Z", refreshed_at: null };
    client.rpc.mockResolvedValueOnce({ data: [row, { ...row, id: "22222222-2222-4222-8222-222222222222", user_agent: null, ip: null, refreshed_at: "2026-12-05T00:00:00Z" }], error: null });
    const list = await sessions.listSessions("u1", "11111111-1111-4111-8111-111111111111");
    expect(client.rpc).toHaveBeenCalledWith("list_acadesk_sessions", { p_user_id: "u1" });
    expect(list).toEqual([
      { id: row.id, userAgent: "UA", ip: "1.2.3.4", createdAt: row.created_at, lastActiveAt: row.created_at, current: true },
      { id: "22222222-2222-4222-8222-222222222222", userAgent: "", ip: "", createdAt: row.created_at, lastActiveAt: "2026-12-05T00:00:00Z", current: false },
    ]);
  });
  test("끊기: 지금 기기·잘못된 ID는 400, 없으면 404, 있으면 성공", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    await expect(sessions.revokeSession("u1", id, id)).rejects.toMatchObject({ statusCode: 400 });
    await expect(sessions.revokeSession("u1", "x", null)).rejects.toMatchObject({ statusCode: 400 });
    client.rpc.mockResolvedValueOnce({ data: [], error: null });
    await expect(sessions.revokeSession("u1", id, null)).rejects.toMatchObject({ statusCode: 404 });
    client.rpc.mockResolvedValueOnce({ data: [{ id }], error: null });
    await expect(sessions.revokeSession("u1", id, null)).resolves.toBeUndefined();
    expect(client.rpc).toHaveBeenLastCalledWith("revoke_acadesk_session", { p_user_id: "u1", p_session_id: id });
  });
});
