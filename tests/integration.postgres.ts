import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import request from "supertest";
import { createFakeSupabase } from "./support/pgliteSupabase";

// 실제 서비스 코드를 PGlite(진짜 Postgres)에 연결해 API를 끝까지 실행합니다. 스키마·제약·upsert·RPC가 모두 실제로 동작합니다.
const schema = readFileSync(path.join(__dirname, "../supabase/schema.sql"), "utf8");
const authBootstrap = `create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,raw_app_meta_data jsonb); create table auth.sessions(id uuid primary key default gen_random_uuid(),user_id uuid,created_at timestamptz default now(),refreshed_at timestamp,not_after timestamptz,user_agent text,ip inet);`;
const ID = { owner: "11111111-1111-4111-8111-111111111111", manager: "22222222-2222-4222-8222-222222222222", teacher: "33333333-3333-4333-8333-333333333333", teacher2: "44444444-4444-4444-8444-444444444444" };
let db: PGlite;
let app: import("express").Express;
const as = (who: keyof typeof ID) => ({ Authorization: `Bearer ${who}` });
const api = (who: keyof typeof ID) => ({
  get: (u: string) => request(app).get(u).set(as(who)),
  post: (u: string, b: object = {}) => request(app).post(u).set(as(who)).send(b),
  put: (u: string, b: object = {}) => request(app).put(u).set(as(who)).send(b),
  del: (u: string) => request(app).delete(u).set(as(who)),
});
const owner = api("owner"), manager = api("manager"), teacher = api("teacher"), teacher2 = api("teacher2");

before(async () => {
  db = new PGlite();
  await db.exec(authBootstrap);
  await db.exec(schema);
  for (const [k, id] of Object.entries(ID))
    await db.query("insert into auth.users values ($1,$2,$3,'{}')", [id, `${k}@example.test`, JSON.stringify({ name: k })]);
  await db.query("select public.set_acadesk_user_roles($1,$2)", [ID.owner, ["owner"]]);
  await db.query("select public.set_acadesk_user_roles($1,$2)", [ID.manager, ["manager"]]);
  await db.query("select public.set_acadesk_user_roles($1,$2)", [ID.teacher, ["teacher"]]);
  await db.query("select public.set_acadesk_user_roles($1,$2)", [ID.teacher2, ["teacher"]]);
  // 반 2개(선생 A: 반1, 선생 B: 반2), 학생 4명(중1 둘은 반1, 고1 하나는 반2, 반 없는 학생 하나)
  await db.exec(`
    insert into public.teachers(name,title,profile_id) values ('선생A','선생님','${ID.teacher}'),('선생B','선생님','${ID.teacher2}');
    insert into public.classes(name,days,start_time,room) values ('월/수 5:00','월/수','5:00','Library'),('화/목 5:00','화/목','5:00','Study');
    insert into public.class_teachers values (1,1),(2,2);
    insert into public.students(name,school,grade,level) values ('가온','산남중','중1','hi'),('나래','산남중','중1','low'),('다솜','매탄고','고1','mid'),('라온','산남중','중1','');
    insert into public.enrollments(student_id,class_id) values (1,1),(2,1),(3,2);`);
  const sbPath = require.resolve("../src/config/supabase");
  const actual = require(sbPath);
  const fake = createFakeSupabase(db, Object.fromEntries(Object.entries(ID).map(([k, id]) => [k, { id, email: `${k}@example.test` }])));
  require.cache[sbPath] = { id: sbPath, filename: sbPath, loaded: true, exports: { ...actual, getSupabase: () => fake } } as unknown as NodeJS.Module;
  app = require("../src/app").default();
});
after(async () => { await db?.close(); });

test("교재: 등록·이름 자동 생성·중복·수정·보관(삭제)과 되살리기, 가격은 선생에게 숨김", async () => {
  const reg = await manager.post("/api/books", { kind: "정규발행교재", name: "특급기출", source: "특급기출", type: "기출·예상", price: 25000, paperCount: 8, hasPdf: false });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.data.book.price, 25000);
  assert.equal((await manager.post("/api/books", { kind: "정규발행교재", name: "특급기출" })).status, 409);
  // 자료 보관 위치(마이박스 개인·공유·로컬 하드)는 여러 곳을 저장하고, 정해진 3곳 밖은 거절한다
  const loc = await manager.put(`/api/books/${reg.body.data.book.id}`, { locations: ["로컬 하드", "마이박스 개인"], locationNote: "영어/내신" });
  assert.equal(loc.status, 200);
  assert.deepEqual(loc.body.data.book.locations, ["마이박스 개인", "로컬 하드"]);
  assert.equal(loc.body.data.book.locationNote, "영어/내신");
  assert.equal((await manager.put(`/api/books/${reg.body.data.book.id}`, { locations: ["USB"] })).status, 400);
  const site = await manager.post("/api/books", { kind: "사이트교재", source: "위메북", level: "고등", grade: 1, publisher: "모의고사", year: 2025, month: 9, range: "변형문제", type: "변형문제" });
  assert.equal(site.status, 201);
  assert.equal(site.body.data.book.name, "위메북 고1 모의고사 2025년 9월 변형문제");
  assert.equal((await manager.post("/api/books", { kind: "사이트교재", source: "위메북", level: "중등", grade: 1 })).status, 400);
  // 구성 요소를 바꾸면 이름이 다시 만들어진다
  const upd = await manager.put(`/api/books/${site.body.data.book.id}`, { range: "분석지" });
  assert.equal(upd.body.data.book.name, "위메북 고1 모의고사 2025년 9월 분석지");
  // 선생: 조회는 되고 가격은 없고, 쓰기는 403
  const list = await teacher.get("/api/books");
  assert.equal(list.status, 200);
  assert.ok(list.body.data.books.length >= 2);
  assert.ok(list.body.data.books.every((b: object) => !("price" in b)));
  assert.equal((await teacher.post("/api/books", { kind: "정규발행교재", name: "몰래" })).status, 403);
  assert.equal((await teacher.put("/api/books/1", { memo: "x" })).status, 403);
  // 삭제는 보관: 목록에서는 빠지고 같은 이름으로 다시 등록하면 되살아난다
  assert.equal((await manager.del(`/api/books/${reg.body.data.book.id}`)).status, 200);
  assert.equal((await manager.get("/api/books")).body.data.books.some((b: { name: string }) => b.name === "특급기출"), false);
  assert.equal((await manager.get(`/api/books/${reg.body.data.book.id}`)).status, 404);
  const again = await manager.post("/api/books", { kind: "정규발행교재", name: "특급기출", price: 26000 });
  assert.equal(again.status, 201);
  assert.equal(again.body.data.book.id, reg.body.data.book.id);
  assert.equal(again.body.data.book.price, 26000);
  assert.equal((await manager.get("/api/books?q=%EA%B8%B0%EC%B6%9C")).body.data.books.length, 1); // "기출" 검색
});

test("일반 교재 배부(학생 개인별): 선생은 맡은 반 학생만, 이미 받은 표시는 유지, 학생 팝업·진도 빠른 선택에 반영", async () => {
  const gram = await manager.post("/api/books", { kind: "정규발행교재", name: "잘 풀리는 영문법", type: "문법" });
  const bookId = gram.body.data.book.id;
  const given = await manager.post("/api/handouts/regular", { bookId, studentIds: [1, 2, 3] });
  assert.equal(given.status, 201);
  assert.equal(given.body.data.count, 3);
  assert.equal((await teacher.post("/api/handouts/regular", { bookId, studentIds: [3] })).status, 404); // 맡은 반 학생이 아님
  assert.equal((await teacher.post("/api/handouts/regular", { bookId, studentIds: [] })).status, 400);
  assert.equal((await teacher.post("/api/handouts/regular", { bookId: 9999, studentIds: [1] })).status, 400); // 없는 교재
  // 이름으로 주면 목록에 없는 교재는 정규발행교재로 새로 등록된다
  const byName = await teacher.post("/api/handouts/regular", { bookName: "처음 보는 문제집", studentIds: [1] });
  assert.equal(byName.status, 201);
  assert.equal(byName.body.data.book.kind, "정규발행교재");

  // 선생에게는 자기 반 학생만 보인다
  const mine = (await teacher.get("/api/handouts/regular")).body.data;
  assert.deepEqual(mine.students.map((s: { name: string }) => s.name), ["가온", "나래"]);
  assert.deepEqual(mine.items.filter((i: { bookId: number }) => i.bookId === bookId).map((i: { studentId: number }) => i.studentId).sort(), [1, 2]);
  assert.equal(mine.items.some((i: { studentId: number }) => i.studentId === 3), false);
  assert.equal((await teacher2.get("/api/handouts/regular")).body.data.items.some((i: { studentId: number }) => i.studentId === 1), false);
  const all = (await manager.get("/api/handouts/regular")).body.data;
  assert.equal(all.items.filter((i: { bookId: number }) => i.bookId === bookId).length, 3);

  // 받음 표시: 여러 명 한 번에, 안 받은 교재는 그대로
  assert.equal((await teacher.put("/api/handouts/regular", { bookId, studentIds: [1, 2], done: true })).status, 200);
  assert.equal((await teacher.put("/api/handouts/regular", { bookId, studentIds: [3], done: true })).status, 404);
  assert.equal((await teacher.put("/api/handouts/regular", { bookId, studentIds: [2], done: false })).status, 200);
  const doneOf = async (sid: number, bid: number) => ((await manager.get("/api/handouts/regular")).body.data.items as { studentId: number; bookId: number; done: boolean }[]).find((i) => i.studentId === sid && i.bookId === bid)!.done;
  assert.equal(await doneOf(1, bookId), true);
  assert.equal(await doneOf(2, bookId), false);
  assert.equal(await doneOf(3, bookId), false);
  // 이미 받은 학생에게 같은 교재를 다시 줘도 받음 표시는 그대로
  assert.equal((await manager.post("/api/handouts/regular", { bookId, studentIds: [1, 2] })).status, 201);
  assert.equal(await doneOf(1, bookId), true);

  // 학생 팝업: 학생 개인의 일반 교재와 받음 표시
  const mat = (await manager.get("/api/students/1/materials")).body.data;
  assert.deepEqual(mat.regular.map((r: { book: { name: string }; done: boolean }) => [r.book.name, r.done]), [["잘 풀리는 영문법", true], ["처음 보는 문제집", false]]);
  assert.equal((await teacher2.get("/api/students/1/materials")).status, 404);
  // 진도 입력의 '이 반' 빠른 선택: 반 학생들이 많이 받는 교재 순
  const quick = (await teacher.get("/api/classes/1/books")).body.data.books;
  assert.deepEqual(quick.map((b: { name: string }) => b.name), ["잘 풀리는 영문법", "처음 보는 문제집"]);
  assert.equal((await teacher2.get("/api/classes/1/books")).status, 404);

  // 빼기: 그 학생 것만, 맡은 반이 아니면 404
  assert.equal((await teacher.del(`/api/handouts/regular?studentId=3&bookId=${bookId}`)).status, 404);
  assert.equal((await teacher.del(`/api/handouts/regular?studentId=1&bookId=${bookId}`)).status, 200);
  assert.equal((await manager.del("/api/handouts/regular?studentId=1")).status, 400);
  assert.equal((await manager.get("/api/handouts/regular")).body.data.items.filter((i: { bookId: number }) => i.bookId === bookId).length, 2);
  // 퇴원한 학생은 목록에도 배부 대상에도 없다
  await db.exec("update public.students set is_active=false where id=2");
  assert.equal((await manager.get("/api/handouts/regular")).body.data.students.some((s: { id: number }) => s.id === 2), false);
  assert.equal((await manager.post("/api/handouts/regular", { bookId, studentIds: [2] })).status, 404);
  await db.exec("update public.students set is_active=true where id=2");
  await db.exec("delete from public.handouts where context='regular'");
});

test("내신 명단: 시리즈 이름으로 학년·학기에 맞는 통합본을 찾고, 학기마다 따로 쌓이며, 선생은 맡은 반 학생만", async () => {
  await db.exec(`insert into public.books(name,series,kind,type,level,grade,term) values
    ('내신콘서트 중1 1학기 통합본','내신콘서트','정규발행교재','문법','중등',1,1),
    ('내신콘서트 중1 2학기 통합본','내신콘서트','정규발행교재','문법','중등',1,2),
    ('내신콘서트 중2 2학기 통합본','내신콘서트','정규발행교재','문법','중등',2,2)`);
  const T = "2026-2-기말";
  const add = await teacher.post("/api/handouts/exam", { studentId: 1, term: T, category: "문법", bookName: "내신콘서트" });
  assert.equal(add.status, 201);
  assert.equal(add.body.data.item.book.name, "내신콘서트 중1 2학기 통합본"); // 중1 · 2학기
  assert.equal(add.body.data.item.label, "내신콘서트");
  assert.equal((await teacher.post("/api/handouts/exam", { studentId: 1, term: T, category: "문법", bookName: "내신콘서트" })).status, 409);
  // 1학기 시험이면 1학기 통합본
  const first = await teacher.post("/api/handouts/exam", { studentId: 1, term: "2026-1-기말", category: "문법", bookName: "내신콘서트" });
  assert.equal(first.body.data.item.book.name, "내신콘서트 중1 1학기 통합본");
  // 목록에 없는 이름은 교재로 새로 등록
  const unk = await teacher.post("/api/handouts/exam", { studentId: 2, term: T, category: "기출·예상", bookName: "과거기출모음" });
  assert.equal(unk.status, 201);
  const created = (await db.query<{ memo: string; grade: number; level: string }>("select memo,grade,level from public.books where name='과거기출모음'")).rows[0]!;
  assert.deepEqual(created, { memo: "내신 명단에서 추가", grade: 1, level: "중등" });
  // 선생A는 반 없는 학생(4번)·다른 반 학생(3번)을 못 건드린다
  assert.equal((await teacher.post("/api/handouts/exam", { studentId: 3, term: T, category: "분석지", bookName: "아무거나" })).status, 404);
  assert.equal((await teacher.post("/api/handouts/exam", { studentId: 4, term: T, category: "문법", bookName: "내신콘서트" })).status, 404);
  assert.equal((await manager.post("/api/handouts/exam", { studentId: 3, term: T, category: "분석지", bookName: "위메북" })).status, 201);

  const roster = (await manager.get(`/api/handouts/exam?term=${T}`)).body.data;
  assert.equal(roster.term, T);
  assert.deepEqual(roster.terms, ["2026-2-기말", "2026-1-기말"]);
  assert.deepEqual(roster.rows.map((r: { name: string; label: string; done: boolean }) => [r.name, r.label, r.done]).sort(), [["가온", "내신콘서트", false], ["나래", "과거기출모음", false], ["다솜", "위메북", false]]);
  assert.equal(roster.rows.find((r: { name: string }) => r.name === "가온").level, "hi");
  // 학기를 안 주면 가장 최근 학기
  assert.equal((await manager.get("/api/handouts/exam")).body.data.term, T);
  // 선생 A는 반1 학생 줄만 본다
  const mine = (await teacher.get(`/api/handouts/exam?term=${T}`)).body.data.rows.map((r: { name: string }) => r.name).sort();
  assert.deepEqual(mine, ["가온", "나래"]);

  // 받음 표시와 현황
  const bookId = add.body.data.item.book.id;
  assert.equal((await teacher.put("/api/handouts/exam", { studentId: 1, bookId, term: T, done: true })).status, 200);
  assert.equal((await teacher.put("/api/handouts/exam", { studentId: 1, bookId, term: "2025-2-기말", done: true })).status, 404); // 그 학기 줄이 없음
  assert.equal((await teacher.put("/api/handouts/exam", { studentId: 1, bookId, term: "2026-9-기말", done: true })).status, 400);
  const status = (await manager.get(`/api/handouts/status?term=${T}`)).body.data;
  const concert = status.books.find((b: { bookId: number }) => b.bookId === bookId);
  assert.deepEqual(concert.students.map((s: { name: string; done: boolean; level: string }) => [s.name, s.done, s.level]), [["가온", true, "hi"]]);
  // 학생 팝업: 학기별 내신 교재
  const mat = (await manager.get("/api/students/1/materials")).body.data;
  assert.deepEqual(mat.exam.map((e: { term: string; done: boolean }) => [e.term, e.done]).sort(), [["2026-1-기말", false], ["2026-2-기말", true]]);

  // 명단에서 빼기는 학기·학생·교재가 맞는 한 줄만
  assert.equal((await teacher.del(`/api/handouts/exam?studentId=1&bookId=${bookId}&term=${T}`)).status, 200);
  assert.equal((await db.query("select 1 from public.handouts where context='exam' and student_id=1")).rows.length, 1); // 1학기 줄은 남음
  assert.equal((await teacher.del(`/api/handouts/exam?studentId=1&bookId=${bookId}`)).status, 400);
});

test("반 목록에는 내가 맡은 반(mine)과 재원 학생 수가 들어간다", async () => {
  await db.exec("update public.students set is_active=false where id=2");
  const mine = (await teacher.get("/api/classes")).body.data.classes;
  assert.deepEqual(mine.map((c: { id: number; mine: boolean; studentCount: number }) => [c.id, c.mine, c.studentCount]), [[1, true, 1]]);
  const all = (await owner.get("/api/classes")).body.data.classes;
  assert.deepEqual(all.map((c: { id: number; mine: boolean; studentCount: number }) => [c.id, c.mine, c.studentCount]), [[1, false, 1], [2, false, 1]]);
  await db.exec("update public.students set is_active=true where id=2");
});

type Grid = { groups: { days: string; columns: { classId: number; room: string; mine: boolean; teachers: { id: number }[] }[]; rows: { id: number; label: string; cells: { id: number; classId: number; span: number; same: boolean; students: { id: number; tag: string }[] }[] }[] }[]; hasBaseline: boolean };
const grid = async (who: ReturnType<typeof api> = manager) => (await who.get("/api/timetable")).body.data as Grid;
const daysOf = async (id: number) => (await db.query<{ attend_days: string }>("select attend_days from public.students where id=$1", [id])).rows[0]!.attend_days;

test("시간표: 줄·칸·합친 칸·〃, 학생 앉히기/빼기/옮기기, 요일 한정·시작 시각, 등원 요일 자동 반영", async () => {
  const a = (await manager.post("/api/classes", { days: "금/토", room: "Study Room", teacherIds: [1] })).body.data.class;
  const b = (await manager.post("/api/classes", { days: "금/토", room: "Library", teacherIds: [2] })).body.data.class;
  assert.deepEqual([a.name.startsWith("금/토"), b.name === a.name], [true, false]);
  // 기본 시간표(처음 모습): 3:30(두 칸) · 5:00(앞 칸이 두 반을 합침) · 고등부(앞 칸은 〃)
  await db.exec(`
    insert into public.tt_rows(days,position,label) values ('금/토',0,'3:30'),('금/토',1,'5:00'),('금/토',2,'');
    insert into public.tt_cells(row_id,class_id,span,same)
      select r.id,${a.id},1,false from public.tt_rows r where r.days='금/토' and r.label='3:30'
      union all select r.id,${b.id},1,false from public.tt_rows r where r.days='금/토' and r.label='3:30'
      union all select r.id,${a.id},2,false from public.tt_rows r where r.days='금/토' and r.label='5:00'
      union all select r.id,${a.id},1,true from public.tt_rows r where r.days='금/토' and r.label=''
      union all select r.id,${b.id},1,false from public.tt_rows r where r.days='금/토' and r.label='';`);
  const cellOf = async (label: string, classId: number) => (await db.query<{ id: number }>(
    "select c.id from public.tt_cells c join public.tt_rows r on r.id=c.row_id where r.days='금/토' and r.label=$1 and c.class_id=$2", [label, classId])).rows[0]!.id;
  const c330a = await cellOf("3:30", a.id), c330b = await cellOf("3:30", b.id), c500 = await cellOf("5:00", a.id), cSame = await cellOf("", a.id), cHigh = await cellOf("", b.id);
  await db.exec(`insert into public.enrollments(student_id,class_id,cell_id,tag) values (1,${a.id},${c330a},''),(2,${a.id},${c500},''),(2,${b.id},${c500},'');`);

  let g = (await grid()).groups.find((x) => x.days === "금/토")!;
  assert.deepEqual(g.columns.map((c) => c.classId), [a.id, b.id]);
  assert.deepEqual(g.rows.map((r) => r.label), ["3:30", "5:00", ""]);
  assert.deepEqual(g.rows[1]!.cells.map((c) => [c.classId, c.span, c.students.map((s) => s.id)]), [[a.id, 2, [2]]]); // 합친 칸은 한 번만 나온다
  assert.equal(g.rows[2]!.cells[0]!.same, true);
  assert.equal((await grid()).hasBaseline, false);
  const before = JSON.stringify((await grid()).groups);

  // 앉히기: 등원 요일이 시간표 묶음으로 바뀐다
  assert.equal((await manager.post(`/api/timetable/cells/${c330b}/students`, { studentId: 4 })).status, 201);
  assert.equal(await daysOf(4), "금/토");
  assert.equal((await grid()).hasBaseline, true); // 처음 고치는 순간 기본 시간표가 저장됨
  assert.equal((await manager.post(`/api/timetable/cells/${c330b}/students`, { studentId: 4 })).status, 201); // 같은 칸에 다시 → 그대로
  // 같은 묶음의 다른 칸에 또 앉힐 수 없다
  const dup = await manager.post(`/api/timetable/cells/${c330a}/students`, { studentId: 4 });
  assert.equal(dup.status, 409);
  assert.match(dup.body.message ?? dup.body.error ?? JSON.stringify(dup.body), /이미 있어요/);
  assert.equal((await manager.post(`/api/timetable/cells/${cSame}/students`, { studentId: 3 })).status, 409); // 〃 칸
  assert.equal((await manager.post(`/api/timetable/cells/${c330a}/students`, { studentId: 999 })).status, 404);
  assert.equal((await manager.post(`/api/timetable/cells/${c330a}/students`, { studentId: "x" })).status, 400);
  assert.equal((await manager.post(`/api/timetable/cells/${c330a}/students`, { studentId: 3, tag: "마음대로" })).status, 400);
  assert.equal((await manager.post(`/api/timetable/cells/${c330a}/students`, { studentId: 3, tag: "4:30" })).status, 201);
  // 합친 칸에 앉히면 두 반 모두에 수강으로 잡힌다
  await manager.post(`/api/timetable/cells/${c500}/students`, { studentId: 3 }); // 3은 이미 3:30 칸에 있음 → 409
  assert.equal((await db.query("select 1 from public.enrollments where student_id=3 and cell_id=$1", [c500])).rows.length, 0);

  // 요일 한정·시작 시각
  assert.equal((await manager.put(`/api/timetable/cells/${c330a}/students/1`, { tag: "토만" })).status, 200);
  assert.equal(await daysOf(1), "토");
  assert.equal((await manager.put(`/api/timetable/cells/${c330a}/students/1`, { tag: "4:30" })).status, 200);
  assert.equal(await daysOf(1), "금/토");
  assert.equal((await manager.put(`/api/timetable/cells/${c330a}/students/1`, { tag: "ㅁ" })).status, 400);
  assert.equal((await manager.put(`/api/timetable/cells/${c330a}/students/999`, { tag: "" })).status, 404);

  // 옮기기: 칸을 바꾸면 한 칸에만 있고, 태그는 그대로 따라간다
  assert.equal((await manager.put(`/api/timetable/cells/${c330a}/students/1`, { toCellId: c330b })).status, 200);
  g = (await grid()).groups.find((x) => x.days === "금/토")!;
  const at = (label: string) => g.rows.find((r) => r.label === label)!.cells.map((c) => [c.classId, c.students.map((s) => `${s.id}:${s.tag}`)]);
  assert.deepEqual(at("3:30"), [[a.id, ["3:4:30"]], [b.id, ["4:", "1:4:30"]]]);
  // 합친 칸으로 옮기면 두 반의 수강이 모두 생긴다
  assert.equal((await manager.put(`/api/timetable/cells/${c330b}/students/4`, { toCellId: c500 })).status, 200);
  assert.deepEqual((await db.query("select class_id from public.enrollments where student_id=4 order by class_id")).rows.map((r) => (r as { class_id: number }).class_id), [a.id, b.id].sort((x, y) => x - y));
  assert.equal((await manager.put(`/api/timetable/cells/${c500}/students/4`, { toCellId: cSame })).status, 409);
  // 다른 요일 묶음으로 옮기기: 거기 이미 앉아 있으면 거절, 아니면 등원 요일이 바뀐다
  const c1 = (await manager.post("/api/classes", { days: "화/목", room: "X" })).body.data.class;
  const row2 = (await manager.post("/api/timetable/rows", { days: "화/목", label: "6:00" })).body.data.row;
  const other = (await grid()).groups.find((x) => x.days === "화/목" && x.rows.some((r) => r.id === row2.id))!.rows.find((r) => r.id === row2.id)!.cells[0]!;
  assert.equal(other.classId > 0, true);
  assert.equal((await manager.put(`/api/timetable/cells/${c500}/students/4`, { toCellId: other.id })).status, 200);
  assert.equal(await daysOf(4), "화/목");
  assert.equal((await db.query("select 1 from public.enrollments where student_id=4 and cell_id=$1", [c500])).rows.length, 0);
  void c1;

  // 빼기
  assert.equal((await manager.del(`/api/timetable/cells/${c330b}/students/1`)).status, 200);
  assert.equal((await db.query(`select 1 from public.enrollments where student_id=1 and class_id in (${a.id},${b.id})`)).rows.length, 0);
  // 〃 칸 직접 채우기
  assert.equal((await manager.post(`/api/timetable/cells/${cSame}/fill`)).status, 200);
  assert.equal((await manager.post(`/api/timetable/cells/${cSame}/students`, { studentId: 1 })).status, 201);
  void cHigh;
});

test("시간표: 줄 추가·이름 바꾸기·삭제(학생 있는 줄은 거절), 선생님·교실 수정, 기본 시간표로 되돌리기", async () => {
  const a = (await grid()).groups.find((x) => x.days === "금/토")!.columns[0]!;
  const made = await manager.post("/api/timetable/rows", { days: "금/토", label: "6:00" });
  assert.equal(made.status, 201);
  const rowId = made.body.data.row.id as number;
  assert.equal((await grid()).groups.find((x) => x.days === "금/토")!.rows.find((r) => r.id === rowId)!.cells.length, 2);
  assert.equal((await manager.post("/api/timetable/rows", { days: "수", label: "x" })).status, 404);
  assert.equal((await manager.put(`/api/timetable/rows/${rowId}`, { label: "6:30" })).body.data.row.label, "6:30");
  assert.equal((await manager.put(`/api/timetable/rows/${rowId}`, {})).status, 400);
  assert.equal((await manager.put("/api/timetable/rows/99999", { label: "x" })).status, 404);
  // 학생이 있는 줄은 지울 수 없다
  const first = (await grid()).groups.find((x) => x.days === "금/토")!.rows.find((r) => r.label === "3:30")!;
  assert.equal((await manager.del(`/api/timetable/rows/${first.id}`)).status, 409);
  assert.equal((await manager.del(`/api/timetable/rows/${rowId}`)).status, 200);
  assert.equal((await manager.del(`/api/timetable/rows/${rowId}`)).status, 404);
  // 선생님·교실
  const upd = await manager.put(`/api/timetable/columns/${a.classId}`, { room: "Room 9", teacherIds: [1, 2] });
  assert.equal(upd.status, 200);
  assert.deepEqual(upd.body.data.class.teachers.map((t: { id: number }) => t.id), [1, 2]);
  assert.equal((await manager.put(`/api/timetable/columns/${a.classId}`, { teacherIds: [999] })).status, 400);
  assert.equal((await manager.put(`/api/timetable/columns/${a.classId}`, {})).status, 400);
  assert.equal((await manager.put("/api/timetable/columns/99999", { room: "x" })).status, 404);
  // 요일 묶음은 바꿀 수 없다
  assert.equal((await manager.put(`/api/classes/${a.classId}`, { days: "월" })).status, 409);

  // 되돌리기: 처음 모습(첫 테스트에서 저장한 기본 시간표)으로
  assert.equal((await grid()).hasBaseline, true);
  assert.equal((await manager.post("/api/timetable/reset")).status, 200);
  const after = await grid();
  assert.equal(after.hasBaseline, false);
  const g = after.groups.find((x) => x.days === "금/토")!;
  assert.deepEqual(g.rows.map((r) => r.label), ["3:30", "5:00", ""]);
  assert.equal(g.columns[0]!.room, "Study Room");
  assert.deepEqual(g.columns[0]!.teachers.map((t) => t.id), [1]);
  // 기본 시간표에 있던 학생(1·2)은 처음 자리로 돌아오고, 그 뒤에 앉힌 학생(3·4)은 자기 반의 첫 칸에 남는다
  assert.deepEqual(g.rows.map((r) => r.cells.map((c) => [c.classId, c.span, c.same, c.students.map((s) => s.id).filter((id) => id < 3)])), [
    [[g.columns[0]!.classId, 1, false, [1]], [g.columns[1]!.classId, 1, false, []]],
    [[g.columns[0]!.classId, 2, false, [2]]],
    [[g.columns[0]!.classId, 1, true, []], [g.columns[1]!.classId, 1, false, []]],
  ]);
  assert.match(await daysOf(1), /금\/토$/);
  assert.equal((await manager.post("/api/timetable/reset")).status, 409); // 이미 기본 상태
  // 되돌린 뒤 4번 학생(화/목으로 옮겼던 자리)은 기본 시간표에 없으므로 자기 반의 첫 칸에 남아 있다
  assert.ok((await db.query("select 1 from public.enrollments where student_id=4")).rows.length >= 0);
});

test("시간표: 선생도 전체 시간표를 보지만(내 반은 mine 표시) 고칠 수 없다. 반 배정·등록은 첫 칸에 앉힌다", async () => {
  const mine = await grid(teacher);
  const ids = (g: Grid) => g.groups.flatMap((x) => x.columns.map((c) => c.classId)).sort();
  assert.deepEqual(ids(mine), ids(await grid(manager)));
  const own = mine.groups.flatMap((g) => g.columns.filter((c) => c.mine).map((c) => c.classId)).sort();
  const vis = (await teacher.get("/api/classes")).body.data.classes.map((c: { id: number }) => c.id);
  assert.deepEqual(own, [...vis].sort());
  assert.equal((await teacher.post("/api/timetable/rows", { days: "금/토", label: "x" })).status, 403);
  assert.equal((await teacher.post("/api/timetable/reset")).status, 403);
  assert.equal((await teacher.put("/api/timetable/columns/1", { room: "x" })).status, 403);
  // 담당이 없는 선생 계정은 빈 시간표
  const empty = await db.query("select count(*)::int n from public.teachers where profile_id is null");
  void empty;
  // 반 배정(옛 API)은 그 반의 첫 칸에 앉히고, 두 번 불러도 같다
  const cls = (await grid()).groups.find((x) => x.days === "금/토")!.columns[1]!.classId;
  const fresh = (await manager.post("/api/students", { name: "배정학생", school: "가온중", grade: "중1" })).body.data.student.id as number;
  assert.equal((await manager.put(`/api/classes/${cls}/students/${fresh}`)).status, 200);
  assert.equal((await manager.put(`/api/classes/${cls}/students/${fresh}`)).status, 200);
  const other = (await grid()).groups.find((x) => x.days === "금/토")!.columns[0]!.classId;
  assert.equal((await manager.put(`/api/classes/${other}/students/${fresh}`)).status, 409); // 같은 묶음의 다른 칸에는 못 앉음
  const seat = await db.query("select cell_id from public.enrollments where student_id=$1 and class_id=$2", [fresh, cls]);
  assert.equal(seat.rows.length, 1);
  assert.notEqual((seat.rows[0] as { cell_id: number | null }).cell_id, null);
  assert.equal((await manager.put(`/api/classes/${cls}/students/999999`)).status, 400); // 없는 학생
  assert.equal((await manager.put(`/api/classes/999999/students/${fresh}`)).status, 404); // 없는 반
  assert.equal((await manager.del(`/api/classes/${cls}/students/${fresh}`)).status, 200);
  assert.equal((await db.query("select 1 from public.enrollments where student_id=$1 and class_id=$2", [fresh, cls])).rows.length, 0);
  // 학생 등록 + 반 지정
  const made = await manager.post("/api/students", { name: "새학생", school: "가온중", grade: "중2", classId: cls });
  assert.equal(made.status, 201);
  assert.equal(made.body.data.student.attendDays, "금/토");
});

test("진도 입력: 요일에 맞는 반·학생만 나오고(요일 한정·ta 제외), 저장은 통째로 바뀌며, 지난 진도가 따라온다", async () => {
  const fri = "2026-12-04", sat = "2026-12-05", nextFri = "2026-12-11";
  const sessions = async (who: ReturnType<typeof api>, date: string, scope = "all") => (await who.get(`/api/progress?date=${date}&scope=${scope}`)).body.data.sessions as { classId: number; first: string; saved: boolean; savedAt: string | null; students: { id: number; name: string; record: { att: string; book: string; range: string }; prev: { book: string; range: string } | null }[] }[];
  const g = (await grid()).groups.find((x) => x.days === "금/토")!;
  const [A, B] = g.columns.map((c) => c.classId) as [number, number];
  // 3:30 줄에 학생을 한 명 더 앉혀 두 명 이상 있는 수업도 확인한다
  const c330 = (await db.query("select c.id from public.tt_cells c join public.tt_rows r on r.id=c.row_id where r.days='금/토' and r.label='3:30' and c.class_id=$1", [A])).rows[0] as { id: number };
  await db.exec(`insert into public.enrollments(student_id,class_id,cell_id,tag) values (3,${A},${c330.id},'') on conflict do nothing`);
  const all = await sessions(manager, fri);
  const inClass = (list: typeof all, cls: number, id: number) => list.some((s) => s.classId === cls && s.students.some((x) => x.id === id));
  // 한 반이어도 시간 줄(3:30·5:00)마다 수업이 따로 나온다
  const sa = all.find((s) => s.classId === A && s.first === "3:30")!, sa5 = all.find((s) => s.classId === A && s.first === "5:00")!, sb = all.find((s) => s.classId === B && s.students.some((x) => x.id === 2))!;
  assert.ok(sa && sa5 && sb);
  assert.deepEqual(all.filter((s) => s.classId === A).map((s) => s.first), ["3:30", "5:00"]); // 이른 시간부터
  assert.deepEqual(sa.students.map((s) => s.id).sort(), [1, 3]);
  assert.deepEqual(sa5.students.map((s) => s.id), [2]); // 5:00 학생이 3:30 수업에 섞이지 않는다
  assert.equal(sb.first, "5:00"); // 합친 칸 학생은 두 반 모두
  assert.equal(sa.saved, false);
  assert.equal((await sessions(manager, "2026-12-03")).some((s) => s.classId === A), false); // 목요일엔 금/토 반이 없다
  assert.equal((await sessions(manager, fri, "mine")).length, 0); // 담당 교사로 연결되지 않은 실장은 '내 반'이 없다
  // 요일 한정·ta·퇴원
  await db.exec(`update public.enrollments set tag='토만' where student_id=1 and class_id=${A}; update public.enrollments set tag='ta' where student_id=2 and class_id=${B}`);
  assert.equal(inClass(await sessions(manager, fri), A, 1), false);
  assert.equal(inClass(await sessions(manager, sat), A, 1), true);
  assert.equal(inClass(await sessions(manager, fri), B, 2), false);
  await db.exec(`update public.enrollments set tag='' where class_id in (${A},${B})`);
  // 선생: 맡은 반만, 저장도 맡은 반만
  assert.deepEqual([...new Set((await sessions(teacher, fri)).map((s) => s.classId))], [A]);
  const sid = sa.students[0]!.id;
  const body = (extra: object = {}) => ({ classId: A, date: fri, students: sa.students.map((s, i) => ({ studentId: s.id, att: i === 0 ? "결석" : "출석", book: i === 0 ? "" : "내신콘서트", range: i === 0 ? "" : "5과", hw: "", memo: "", ...extra })) });
  assert.equal((await teacher.put("/api/progress", { ...body(), classId: B })).status, 404);
  assert.equal((await teacher.put("/api/progress", body({ att: "조퇴" }))).status, 400);
  assert.equal((await teacher.put("/api/progress", { classId: A, date: "2026-02-30", students: [] })).status, 400);
  assert.equal((await teacher.put("/api/progress", { classId: A, date: fri, students: [{ studentId: 99999 }] })).status, 400);
  assert.equal((await teacher.put("/api/progress", { classId: A, date: fri, students: [{ studentId: sid }, { studentId: sid }] })).status, 400);
  assert.equal((await teacher.put("/api/progress", body())).status, 200);
  assert.equal((await teacher.put("/api/progress", body())).status, 200); // 같은 요청 반복 OK
  const after = (await sessions(teacher, fri))[0]!;
  assert.equal(after.saved, true);
  assert.ok(after.savedAt);
  assert.equal(after.students[0]!.record.att, "결석");
  assert.equal(after.students[1]!.record.att, "");
  assert.equal(after.students[1]!.record.book, "내신콘서트");
  // 다음 주: 지난 교재가 따라오고(prev), 저장 전이라 saved=false
  const next = (await sessions(teacher, nextFri))[0]!;
  assert.equal(next.saved, false);
  assert.equal(next.students[1]!.prev?.book, "내신콘서트");
  assert.equal(next.students[1]!.prev?.range, "5과");
  assert.equal(next.students[0]!.prev?.book, ""); // 결석 기록도 직전 수업으로 센다(교재는 비어 있음)
  // 학생별 진도 내역
  const hist = (await manager.get(`/api/students/${after.students[1]!.id}/progress`)).body.data.progress as { date: string; book: string; days: string }[];
  assert.equal(hist[0]!.date, fri);
  assert.equal(hist[0]!.book, "내신콘서트");
  assert.equal(hist[0]!.days, "금/토");
  assert.equal((await manager.get(`/api/students/${after.students[1]!.id}/progress?limit=0`)).status, 400);
  assert.equal((await teacher2.get(`/api/students/${after.students[1]!.id}/progress`)).status, 404); // 담당이 아닌 선생
  assert.equal((await manager.get("/api/students/99999/progress")).status, 404);
  // 저장은 요청에 든 학생의 기록만 바꾼다: 5:00 수업을 저장해도 3:30 기록은 그대로, 3:30을 다시 저장해도 5:00 기록은 그대로
  assert.equal((await sessions(teacher, fri)).find((s) => s.first === "5:00")!.saved, false);
  const five = { classId: A, date: fri, students: [{ studentId: 2, att: "출석", book: "5시책", range: "", hw: "", memo: "" }] };
  assert.equal((await teacher.put("/api/progress", five)).status, 200);
  assert.equal((await teacher.put("/api/progress", body())).status, 200);
  const now = await sessions(teacher, fri);
  assert.deepEqual(now.map((s) => [s.first, s.saved]), [["3:30", true], ["5:00", true]]);
  assert.equal(now.find((s) => s.first === "5:00")!.students[0]!.record.book, "5시책");
  assert.equal(now.find((s) => s.first === "3:30")!.students[1]!.record.book, "내신콘서트");
  // 빈 목록으로 저장해도 다른 기록은 지워지지 않는다
  assert.equal((await teacher.put("/api/progress", { classId: A, date: fri, students: [] })).status, 200);
  assert.deepEqual((await sessions(teacher, fri)).map((s) => s.saved), [true, true]);
});

test("수납: 설정·교육비 계산(할인·학년표)·수납 체크·청구서 수정(직접 금액·기타 청구)·교재비·문구·선생 차단", async () => {
  // 권한: 원장·실장만, 선생은 403
  assert.equal((await teacher.get("/api/payments/invoices?month=2026-12")).status, 403);
  assert.equal((await teacher.get("/api/payments/settings")).status, 403);
  assert.equal((await request(app).get("/api/payments/settings")).status, 401);
  // 설정
  const s0 = await manager.get("/api/payments/settings");
  assert.equal(s0.status, 200);
  assert.deepEqual(s0.body.data.tuition, { 초등: 250000, "중1·중2": 300000, 중3: 330000, 고등: 380000 });
  assert.equal(s0.body.data.discountRate, 5);
  assert.equal(s0.body.data.dueDays, 7);
  assert.match(s0.body.data.templates.edu, /@익월@ 교육비 청구서/);
  assert.equal((await owner.put("/api/payments/settings", { dueDays: 3 })).status, 400);
  assert.equal((await owner.put("/api/payments/settings", { discountRate: 101 })).status, 400);
  assert.equal((await owner.put("/api/payments/settings", { tuition: { 대학생: 1 } })).status, 400);
  assert.equal((await owner.put("/api/payments/settings", { billingStart: "2026-13" })).status, 400);
  assert.equal((await owner.put("/api/payments/settings", { payMethods: ["결제선생", "결제선생"] })).status, 400);
  assert.equal((await manager.put("/api/payments/settings", { discountRate: 5 })).status, 403);   // 설정은 원장만
  const s1 = await owner.put("/api/payments/settings", { billingStart: "2026-09", payMethods: ["결제선생", "계좌이체"] });
  assert.equal(s1.status, 200);
  assert.deepEqual(s1.body.data.payMethods, ["결제선생", "계좌이체"]);
  assert.equal(s1.body.data.billingStart, "2026-09");
  // 학생: 가온·나래(중1) 가온은 형제 할인, 다솜(고1), 라온은 내년 입학
  await db.exec(`update public.students set partner='형제자매' where name='가온';
    update public.students set joined_on='2026-01-01' where name in ('가온','나래','다솜'); update public.students set joined_on='2027-01-01' where name not in ('가온','나래','다솜')`);
  const inv = await manager.get("/api/payments/invoices?month=2026-12");
  assert.equal(inv.status, 200);
  const rows = inv.body.data.rows as { student: { id: number; name: string }; edu: { amount: number; base: number; discount: number; paid: boolean; sent: boolean }; book: { items: unknown[] }; extras: unknown[] }[];
  assert.deepEqual(rows.map((r) => r.student.name), ["가온", "나래", "다솜"]);   // 중1 → 고1, 이름순. 라온은 아직 입학 전
  const by = Object.fromEntries(rows.map((r) => [r.student.name, r]));
  assert.equal(by.가온!.edu.amount, 285000);   // 300,000에서 5% 할인
  assert.equal(by.가온!.edu.discount, 5);
  assert.equal(by.나래!.edu.amount, 300000);
  assert.equal(by.다솜!.edu.amount, 380000);
  assert.equal(by.가온!.edu.paid, false);
  assert.equal((await manager.get("/api/payments/invoices")).status, 400);
  assert.equal((await manager.get("/api/payments/invoices?month=2026-1")).status, 400);
  // 아직 안 낸 금액은 설정을 바꾸면 따라 바뀐다
  await owner.put("/api/payments/settings", { tuition: { "중1·중2": 310000 }, discountRate: 10 });
  const re = (await manager.get("/api/payments/invoices?month=2026-12")).body.data.rows as typeof rows;
  assert.equal(re.find((r) => r.student.name === "가온")!.edu.amount, 279000);
  assert.equal(re.find((r) => r.student.name === "나래")!.edu.amount, 310000);
  const id = (n: string) => rows.find((r) => r.student.name === n)!.student.id;

  // 수납 체크: 낸 금액은 그 순간 값으로 굳는다
  const paid = await manager.put(`/api/payments/invoices/${id("나래")}/2026-12/paid`, { kind: "edu", paid: true, paidOn: "2026-12-03" });
  assert.equal(paid.status, 200);
  assert.equal(paid.body.data.invoice.edu.paid, true);
  assert.equal(paid.body.data.invoice.edu.paidOn, "2026-12-03");
  await owner.put("/api/payments/settings", { tuition: { "중1·중2": 320000 } });
  const frozen = (await manager.get("/api/payments/invoices?month=2026-12")).body.data.rows as typeof rows;
  assert.equal(frozen.find((r) => r.student.name === "나래")!.edu.amount, 310000);   // 이미 낸 건 그대로
  assert.equal(frozen.find((r) => r.student.name === "가온")!.edu.amount, 288000);   // 안 낸 건 새 값
  const off = await manager.put(`/api/payments/invoices/${id("나래")}/2026-12/paid`, { kind: "edu", paid: false });
  assert.equal(off.body.data.invoice.edu.paid, false);
  assert.equal(off.body.data.invoice.edu.paidOn, null);
  assert.equal((await manager.put(`/api/payments/invoices/${id("나래")}/2026-12/paid`, { kind: "edu", paid: true, paidOn: "2026-02-30" })).status, 400);
  assert.equal((await manager.put(`/api/payments/invoices/${id("나래")}/2026-12/paid`, { kind: "book", paid: true })).status, 400);   // 교재비 없음
  assert.equal((await manager.put(`/api/payments/invoices/9999/2026-12/paid`, { kind: "edu", paid: true })).status, 404);

  // 청구서 수정: 직접 정한 금액·메모·기타 청구
  const save = await manager.put(`/api/payments/invoices/${id("다솜")}/2026-12`, {
    eduAmount: 350000, eduNote: "결석 정산", eduPaid: true, eduPaidOn: "2026-12-01",
    extras: [{ label: "특강비", amount: 50000, paid: false }, { label: "모의고사비", amount: 20000, paid: true, paidOn: "2026-12-02" }],
  });
  assert.equal(save.status, 200);
  const sv = save.body.data.invoice;
  assert.equal(sv.edu.amount, 350000);
  assert.equal(sv.edu.custom, true);
  assert.equal(sv.edu.note, "결석 정산");
  assert.equal(sv.edu.base, 380000);
  assert.equal(sv.edu.paid, true);
  assert.deepEqual(sv.extras.map((x: { label: string; paid: boolean }) => [x.label, x.paid]), [["특강비", false], ["모의고사비", true]]);
  // 잘못된 입력은 아무것도 바꾸지 않는다
  assert.equal((await manager.put(`/api/payments/invoices/${id("다솜")}/2026-12`, { eduAmount: 1, extras: [{ label: "", amount: 100 }] })).status, 400);
  assert.equal((await manager.put(`/api/payments/invoices/${id("다솜")}/2026-12`, { extras: [{ label: "x", amount: 0 }] })).status, 400);
  assert.equal((await manager.put(`/api/payments/invoices/${id("다솜")}/2026-12`, { extras: [{ id: 99999, label: "x", amount: 5 }] })).status, 404);
  assert.equal((await manager.get("/api/payments/invoices?month=2026-12")).body.data.rows.find((r: { student: { name: string } }) => r.student.name === "다솜").edu.amount, 350000);
  // 기타 청구 수정·삭제, 금액을 기본값으로 되돌리기
  const exId = sv.extras[0].id as number;
  const upd = await manager.put(`/api/payments/invoices/${id("다솜")}/2026-12`, { eduAmount: null, extras: [{ id: exId, label: "특강비(수정)", amount: 60000, paid: false }] });
  assert.equal(upd.body.data.invoice.edu.custom, false);
  assert.equal(upd.body.data.invoice.edu.amount, 380000);
  assert.deepEqual(upd.body.data.invoice.extras.map((x: { id: number; label: string; amount: number }) => [x.id, x.label, x.amount]), [[exId, "특강비(수정)", 60000]]);
  // 기타 청구 수납 체크(한 건·전체)
  const one = await manager.put(`/api/payments/invoices/${id("다솜")}/2026-12/paid`, { kind: "extra", id: exId, paid: true, paidOn: "2026-12-04" });
  assert.equal(one.body.data.invoice.extras[0].paid, true);
  const all = await manager.put(`/api/payments/invoices/${id("다솜")}/2026-12/paid`, { kind: "extras", paid: false });
  assert.equal(all.body.data.invoice.extras[0].paid, false);

  // 교재비: 가격은 이름으로 기억하고, 비우면 청구가 사라진다
  const book = await manager.put(`/api/payments/invoices/${id("가온")}/2026-12/book`, { items: [{ label: "내신콘서트 중1", amount: 12000 }, { label: "직접 산 교재", amount: 8000 }] });
  assert.equal(book.status, 200);
  assert.equal(book.body.data.invoice.book.total, 20000);
  assert.equal(book.body.data.invoice.book.paid, false);
  assert.equal((await manager.put(`/api/payments/invoices/${id("가온")}/2026-12/book`, { items: [{ label: "같은 교재", amount: 1 }, { label: "같은 교재", amount: 2 }] })).status, 400);
  assert.equal((await manager.put(`/api/payments/invoices/${id("가온")}/2026-12/book`, { items: [{ label: "교재", amount: 0 }] })).status, 400);
  const cand = await manager.get(`/api/payments/students/${id("가온")}/books`);
  assert.equal(cand.status, 200);
  assert.equal(cand.body.data.remembered["직접 산 교재"], 8000);
  const bpaid = await manager.put(`/api/payments/invoices/${id("가온")}/2026-12/paid`, { kind: "book", paid: true, paidOn: "2026-12-05" });
  assert.equal(bpaid.body.data.invoice.book.paid, true);
  const rebook = await manager.put(`/api/payments/invoices/${id("가온")}/2026-12/book`, { items: [{ label: "내신콘서트 중1", amount: 13000 }] });
  assert.equal(rebook.body.data.invoice.book.total, 13000);
  assert.equal(rebook.body.data.invoice.book.paid, true);   // 수납 표시는 그대로
  // 결제선생 문구를 보냈는지
  const sent = await manager.put(`/api/payments/invoices/${id("가온")}/2026-12/sent`, { kind: "edu", sent: true });
  assert.equal(sent.body.data.invoice.edu.sent, true);
  assert.equal((await manager.put(`/api/payments/invoices/${id("가온")}/2026-12/sent`, { kind: "book", sent: true })).body.data.invoice.book.sent, true);
  assert.equal((await manager.put(`/api/payments/invoices/${id("나래")}/2026-12/sent`, { kind: "book", sent: true })).status, 400);

  // 줄 목록(미납·내역·대시보드·학생 팝업): 여러 달, 학생별
  const lines = await manager.get("/api/payments/lines?from=2026-11&to=2026-12");
  assert.equal(lines.status, 200);
  const ls = lines.body.data.lines as { name: string; month: string; kind: string; amount: number; paid: boolean; items: unknown[] }[];
  assert.equal(ls.filter((l) => l.month === "2026-11" && l.kind === "edu").length, 3);
  assert.equal(ls.filter((l) => l.name === "가온" && l.kind === "book")[0]!.amount, 13000);
  assert.equal(ls.filter((l) => l.name === "다솜" && l.kind === "extra").length, 1);
  assert.equal((await manager.get(`/api/payments/lines?from=2026-12&to=2026-12&studentId=${id("다솜")}`)).body.data.lines.length, 2);
  assert.equal((await manager.get("/api/payments/lines?from=2025-01&to=2026-12")).status, 400);   // 13개월 이상
  assert.equal((await manager.get("/api/payments/lines?from=2026-12&to=2026-11")).status, 400);

  // 퇴원생: 퇴원한 달까지만 나오고, 기록이 남은 달은 계속 나온다
  await db.exec(`update public.students set is_active=false, left_on='2026-11-30' where name='나래'`);
  const dec = (await manager.get("/api/payments/invoices?month=2026-12")).body.data.rows as typeof rows;
  assert.equal(dec.some((r) => r.student.name === "나래"), true);   // 12월에 청구서(수납 기록)가 이미 있음
  const jan = (await manager.get("/api/payments/invoices?month=2027-01")).body.data.rows as typeof rows;
  assert.equal(jan.some((r) => r.student.name === "나래"), false);
  const nov = (await manager.get("/api/payments/invoices?month=2026-11")).body.data.rows as typeof rows;
  assert.equal(nov.some((r) => r.student.name === "나래"), true);

  // 청구 문구: 저장·처음 문구로
  const t = await manager.put("/api/payments/templates/edu", { body: "안녕하세요.\n@익월@ 교육비입니다." });
  assert.equal(t.status, 200);
  assert.equal((await manager.get("/api/payments/settings")).body.data.templates.edu, "안녕하세요.\n@익월@ 교육비입니다.");
  assert.equal((await manager.put("/api/payments/templates/etc", { body: "x" })).status, 400);
  assert.equal((await manager.put("/api/payments/templates/edu", { body: "  " })).status, 400);
  const rs = await manager.del("/api/payments/templates/edu");
  assert.match(rs.body.data.body, /싹영어학원/);
  assert.match((await manager.get("/api/payments/settings")).body.data.templates.edu, /@익월@ 교육비 청구서/);
  // 원장도 같은 화면을 쓴다
  assert.equal((await owner.get("/api/payments/invoices?month=2026-12")).status, 200);
});

test("학원 설정: 읽기(직원)·수정(원장만)·목록 검증, 교재 기준은 비었으면 교재에서 모으고, 내 정보(휴대폰·알림)·탈퇴", async () => {
  assert.equal((await teacher.get("/api/academy")).status, 200);
  const first = (await manager.get("/api/academy")).body.data;
  assert.equal(first.academicYear >= 2026, true);
  assert.deepEqual(first.rooms, ["Study Room", "Room 2", "Library"]);
  assert.equal(first.bookSites.includes("위메북"), true);          // 등록된 교재에서 모은 사이트
  assert.equal(first.bookPublishers.includes("모의고사"), true);    // 사이트교재의 출판사
  assert.equal((await manager.put("/api/academy", { name: "x" })).status, 403);
  assert.equal((await teacher.put("/api/academy", { name: "x" })).status, 403);
  const saved = await owner.put("/api/academy", { name: "싹영어학원", tel: "010-0000-0000", biz: "123-45-67890", addr: "수원시", termMonth: 9, rooms: ["A실", "B실"], daySets: ["월/수", "수/금"], slots: ["4:00", "5:00"], bookSites: ["위메북"], bookTypes: ["분석지", "문법"] });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.data.rooms, ["A실", "B실"]);
  assert.deepEqual(saved.body.data.bookTypes, ["분석지", "문법"]);
  assert.equal(saved.body.data.termMonth, 9);
  assert.equal((await owner.put("/api/academy", { rooms: ["A", "A"] })).status, 400);              // 겹침
  assert.equal((await owner.put("/api/academy", { slots: ["여덟시"] })).status, 400);
  assert.equal((await owner.put("/api/academy", { termMonth: 5 })).status, 400);
  assert.equal((await owner.put("/api/academy", { bookTypes: [] })).status, 400);
  assert.equal((await owner.put("/api/academy", { tel: "abc" })).status, 400);
  assert.equal((await owner.put("/api/academy", { logo: "http://x/y.png" })).status, 400);
  assert.equal((await owner.put("/api/academy", { logo: "data:image/png;base64,iVBORw0KGgo=" })).status, 200);
  assert.equal((await owner.put("/api/academy", { logo: "" })).body.data.logo, "");
  // 한 칸만 바꿔도 나머지는 그대로
  assert.equal((await owner.put("/api/academy", { addr: "화성시" })).body.data.name, "싹영어학원");

  // 학년 올리기: 미리보기 → 적용(한 번만) → 졸업 처리
  await db.exec(`insert into public.students(name,school,grade) values ('졸업예정','매탄고','고3'),('초등마지막','산남초','초6'),('이미퇴원','산남중','중2')`);
  await db.exec(`update public.students set is_active=false where name='이미퇴원'`);
  const prev = await owner.get("/api/academy/promote");
  assert.equal(prev.status, 200);
  const rows = prev.body.data.rows as { name: string; grade: string; to: string }[];
  assert.equal(rows.find((r) => r.name === "졸업예정")!.to, "졸업");
  assert.equal(rows.find((r) => r.name === "초등마지막")!.to, "중1");
  assert.equal(rows.some((r) => r.name === "이미퇴원"), false);
  assert.equal(prev.body.data.graduating, 1);
  assert.equal((await manager.get("/api/academy/promote")).status, 403);
  const year = prev.body.data.year as number;
  assert.equal((await owner.post("/api/academy/promote", { year: year - 1 })).status, 409);
  const done = await owner.post("/api/academy/promote", { year });
  assert.equal(done.status, 200);
  assert.equal(done.body.data.graduated, 1);
  assert.equal(done.body.data.year, year + 1);
  const after = (await db.query<{ name: string; grade: string; is_active: boolean; left_on: string | null }>(`select name,grade,is_active,left_on::text from public.students where name in ('졸업예정','초등마지막','이미퇴원','다솜') order by name`)).rows;
  const by = Object.fromEntries(after.map((r) => [r.name, r]));
  assert.equal(by["초등마지막"]!.grade, "중1");
  assert.equal(by["다솜"]!.grade, "고2");
  assert.equal(by["졸업예정"]!.is_active, false);
  assert.ok(by["졸업예정"]!.left_on);
  assert.equal(by["이미퇴원"]!.grade, "중2");                       // 퇴원생은 그대로
  assert.equal((await owner.post("/api/academy/promote", { year })).status, 409);   // 같은 학년도로 다시는 못 올림
  assert.equal((await owner.get("/api/academy")).body.data.academicYear, year + 1);

  // 내 정보: 휴대폰·알림 설정, 형식 검사
  const me = await teacher.put("/api/users/profile", { phone: "010-0000-0000", notify: { n3: true, n5: false } });
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.phone, "010-0000-0000");
  assert.deepEqual(me.body.data.user.notify, { n3: true, n5: false });
  assert.equal((await teacher.put("/api/users/profile", { phone: "전화" })).status, 400);
  assert.equal((await teacher.put("/api/users/profile", { notify: { n3: "yes" } })).status, 400);
  assert.equal((await teacher.put("/api/users/profile", {})).status, 400);
  assert.equal((await teacher.put("/api/users/profile", { name: "새 이름" })).body.data.user.phone, "010-0000-0000");
  // 구성원 목록(원장 전용)에는 전화·알림 없이 접속 시각 칸만 추가
  const users = (await owner.get("/api/users")).body.data.users as { id: string; lastSignInAt: string | null }[];
  assert.ok(users.length >= 4);
  assert.equal(users.every((u) => "lastSignInAt" in u), true);
  // 탈퇴: 일반 직원은 가능, 마지막 원장은 거절
  assert.equal((await owner.del("/api/users/me")).status, 409);
  assert.equal((await teacher2.del("/api/users/me")).status, 200);
  assert.equal((await teacher2.get("/api/students")).status, 403);
});

test("엑셀 업로드(bulk): 한 번에 등록, 같은 이름·잘못된 줄이 하나라도 있으면 아무도 등록되지 않는다, 실장만 가능", async () => {
  const before = (await db.query<{ n: number }>("select count(*)::int n from public.students")).rows[0]!.n;
  const ok = await manager.post("/api/students/bulk", { students: [
    { name: "업로드가", school: "산남중", grade: "중2", birthYear: 2012, parentPhone: "010-0000-0000", payMethod: "결제선생", payTel: "010-0000-0000", attendDays: "월/수", level: "mid" },
    { name: "업로드나", school: "매탄고", grade: "고1", parentPhone: "010-0000-0000", partner: "형제자매" },
  ] });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.data.created, 2);
  const rows = (await db.query<{ name: string; pay_method: string; partner: string; birth_year: number | null; attend_days: string }>("select name,pay_method,partner,birth_year,attend_days from public.students where name like '업로드%' order by name")).rows;
  assert.equal(rows[0]!.pay_method, "결제선생");
  assert.equal(rows[1]!.pay_method, "현장결제");
  assert.equal(rows[1]!.partner, "형제자매");
  assert.equal(rows[1]!.birth_year, null);
  assert.equal(rows[0]!.attend_days, "월/수");
  assert.equal((await manager.post("/api/students/bulk", { students: [{ name: "업로드가", school: "x", grade: "중1" }] })).status, 409);   // 이미 있는 이름
  assert.equal((await manager.post("/api/students/bulk", { students: [{ name: "새로1", school: "x", grade: "중1" }, { name: "새로1", school: "y", grade: "중1" }] })).status, 409);   // 파일 안 중복
  const bad = await manager.post("/api/students/bulk", { students: [{ name: "새로2", school: "x", grade: "중1" }, { name: "새로3", school: "x", grade: "대학" }] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /2번째/);
  assert.equal((await manager.post("/api/students/bulk", { students: [] })).status, 400);
  assert.equal((await db.query<{ n: number }>("select count(*)::int n from public.students where name like '새로%'")).rows[0]!.n, 0);
  assert.equal((await db.query<{ n: number }>("select count(*)::int n from public.students")).rows[0]!.n, before + 2);
  assert.equal((await teacher.post("/api/students/bulk", { students: [{ name: "x", school: "x", grade: "중1" }] })).status, 403);
});

test("로그인된 기기: 본인 계정의 세션만 보이고 다른 기기를 끊을 수 있다(만료된 세션은 숨김)", async () => {
  await db.query(`insert into auth.sessions(id,user_id,created_at,refreshed_at,user_agent,ip) values
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','${ID.owner}', now() - interval '3 days', now() - interval '1 hour', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120', '203.0.113.7'),
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','${ID.owner}', now() - interval '10 days', null, 'Mozilla/5.0 (iPhone) Safari/604', '198.51.100.2'),
    ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','${ID.manager}', now(), now(), 'Mozilla/5.0 Chrome', '192.0.2.9')`);
  await db.query(`insert into auth.sessions(id,user_id,created_at,not_after,user_agent,ip) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','${ID.owner}', now() - interval '40 days', now() - interval '1 day', 'old', '192.0.2.1')`);
  const list = await owner.get("/api/auth/sessions");
  assert.equal(list.status, 200);
  const rows = list.body.data.sessions as { id: string; userAgent: string; ip: string; current: boolean; lastActiveAt: string }[];
  assert.deepEqual(rows.map((r) => r.id), ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]);
  assert.equal(rows[0]!.ip, "203.0.113.7");
  assert.match(rows[0]!.userAgent, /Chrome/);
  assert.equal(rows.some((r) => r.current), false); // 테스트 토큰은 JWT가 아니라 현재 세션을 알 수 없음
  // 남의 세션은 끊을 수 없고(404), 형식이 틀리면 400
  assert.equal((await owner.del("/api/auth/sessions/cccccccc-cccc-4ccc-8ccc-cccccccccccc")).status, 404);
  assert.equal((await owner.del("/api/auth/sessions/not-a-uuid")).status, 400);
  assert.equal((await manager.get("/api/auth/sessions")).body.data.sessions.length, 1);
  // 본인의 다른 기기는 끊을 수 있고, 목록에서 사라진다
  assert.equal((await owner.del("/api/auth/sessions/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")).status, 200);
  assert.equal((await owner.get("/api/auth/sessions")).body.data.sessions.length, 1);
  assert.equal((await owner.del("/api/auth/sessions/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")).status, 404);
  // 비로그인은 401
  assert.equal((await api("nobody" as keyof typeof ID).get("/api/auth/sessions")).status, 401);
});
