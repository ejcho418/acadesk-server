import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { test, before, beforeEach, after } from "node:test";

const schema = readFileSync(
  path.join(__dirname, "../supabase/schema.sql"),
  "utf8",
);
const seed = readFileSync(path.join(__dirname, "../supabase/seed.sql"), "utf8");
const schemaV1 = readFileSync(path.join(__dirname, "fixtures/schema.v1.sql"), "utf8");
const seedV1 = readFileSync(path.join(__dirname, "fixtures/seed.v1.sql"), "utf8");
const ownerId = "11111111-1111-4111-8111-111111111111";
const teacherId = "22222222-2222-4222-8222-222222222222";
// 로컬 검사에만 Supabase Auth의 역할·계정 테이블을 준비합니다. 실제 Supabase 프로젝트에는 이미 있습니다.
const authBootstrap = `create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,raw_app_meta_data jsonb); create table auth.sessions(id uuid primary key default gen_random_uuid(),user_id uuid,created_at timestamptz default now(),refreshed_at timestamp,not_after timestamptz,user_agent text,ip inet);`;
let db: PGlite;
const q = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;

before(async () => {
  db = new PGlite();
  await db.exec(authBootstrap);
  await db.exec(schema);
});
beforeEach(async () => {
  await db.exec(
    "reset role; truncate auth.users,public.profiles,public.teachers,public.students,public.classes,public.books,public.exam_schedules,public.tuition_rates,public.invoices,public.message_templates,public.book_prices,public.student_snapshots restart identity cascade;",
  );
  await db.query(
    `insert into auth.users values ($1,'owner@example.test','{"name":"원장"}','{}'),($2,'teacher@example.test','{"name":"선생"}','{}')`,
    [ownerId, teacherId],
  );
  await db.query(
    "select public.set_acadesk_user_roles($1,$2)",
    [ownerId, ["owner"]],
  );
});
after(async () => {
  await db?.close();
});

test("빈 DB에 구조를 만들고 재실행해도 기존 프로필·데이터를 보존한다", async () => {
  const fresh = new PGlite();
  const id = "55555555-5555-4555-8555-555555555555";
  try {
    await fresh.exec(authBootstrap);
    await fresh.query(
      `insert into auth.users values ($1,'before@example.test','{"name":"먼저 만든 계정"}','{}')`,
      [id],
    );
    await fresh.exec(schema);
    const tables = await fresh.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema='public' order by table_name",
    );
    assert.deepEqual(
      tables.rows.map((row) => row.table_name),
      ["academy_settings","billing_settings","book_prices","books","class_books","class_teachers","classes","enrollments","exam_schedules","handouts","invoice_items","invoices","message_templates","profiles","progress_records","student_snapshots","students","teachers","timetable_baseline","tt_cells","tt_rows","tuition_rates"],
    );
    // 스키마 전에 있던 Auth 계정도 프로필이 생기고, 역할은 비어 있다.
    const profile = await fresh.query<{ name: string; roles: string[] }>(
      "select name,roles from public.profiles where id=$1",
      [id],
    );
    assert.equal(profile.rows[0].name, "먼저 만든 계정");
    assert.deepEqual(profile.rows[0].roles, []);
    await fresh.exec(seed);
    await fresh.exec("update public.students set name='보존할 이름' where id=1");
    await fresh.exec(schema);
    await fresh.exec(seed);
    const students = await fresh.query<{ name: string }>(
      "select name from public.students order by id",
    );
    assert.equal(students.rows.length, 40);
    // 재실행해도 선생님·교재·반이 중복으로 늘지 않는다.
    assert.equal((await fresh.query("select 1 from public.teachers")).rows.length, 6);
    assert.equal((await fresh.query("select 1 from public.books")).rows.length, 6);
    assert.equal((await fresh.query("select 1 from public.tuition_rates")).rows.length, 4);
    assert.equal(students.rows[0].name, "보존할 이름");
  } finally {
    await fresh.close();
  }
});

test("seed는 더미 학생 40명과 6개 반을 만들고 모든 학생을 한 반에 배정한다", async () => {
  await db.exec(seed);
  assert.equal((await q("select 1 from public.students")).length, 40);
  assert.equal((await q("select 1 from public.classes")).length, 6);
  const unassigned = await q(
    "select s.id from public.students s where not exists (select 1 from public.enrollments e where e.student_id=s.id)",
  );
  assert.equal(unassigned.length, 0);
  const grades = await q<{ grade: string }>(
    "select distinct grade from public.students",
  );
  assert.ok(grades.some((row) => row.grade.startsWith("초")));
  assert.ok(grades.some((row) => row.grade.startsWith("중")));
  assert.ok(grades.some((row) => row.grade.startsWith("고")));
  // 제휴 할인 대상(싹수학) 중 초등부가 있어야 "초등부 제외" 규칙을 테스트할 수 있다.
  const partners = await q<{ grade: string }>(
    "select grade from public.students where partner='싹수학'",
  );
  assert.ok(partners.some((row) => row.grade.startsWith("초")));
  assert.ok(partners.some((row) => !row.grade.startsWith("초")));
  // 결제수단 세 가지와 수준이 모두 들어 있고, 결제선생 학생은 청구서 번호가 있다.
  const methods = await q<{ pay_method: string }>("select distinct pay_method from public.students");
  assert.deepEqual(methods.map((r) => r.pay_method).sort(), ["결제선생", "계좌이체", "현장결제"]);
  assert.equal((await q("select 1 from public.students where pay_method='결제선생' and pay_tel=''")).length, 0);
  assert.equal((await q("select 1 from public.students where level not in ('','hi','mid','low')")).length, 0);
  // 모든 반에 담당 선생님이 있고, 등원 요일은 배정된 반의 요일과 같다.
  assert.equal((await q("select 1 from public.classes c where not exists (select 1 from public.class_teachers t where t.class_id=c.id)")).length, 0);
  assert.equal((await q("select 1 from public.students s join public.enrollments e on e.student_id=s.id join public.classes c on c.id=e.class_id where s.attend_days<>c.days")).length, 0);
  // 반별 교재에서 학생별 배부 체크가 만들어진다(받은 학생과 아직인 학생이 모두 있다).
  assert.ok((await q("select 1 from public.handouts where done")).length > 0);
  assert.ok((await q("select 1 from public.handouts where not done")).length > 0);
  assert.equal((await q("select 1 from public.exam_schedules")).length, 4);
  const [tpl] = await q<{ body: string }>("select body from public.message_templates where kind='edu'");
  assert.match(tpl.body, /@익월@ 교육비 청구서/);
});

test("Auth 트리거가 프로필을 만들며 metadata로 역할을 얻을 수 없다", async () => {
  const id = "33333333-3333-4333-8333-333333333333";
  await db.query(
    `insert into auth.users values ($1,'injected@example.test','{"name":"침입자","roles":["owner"],"user_type":"admin"}','{"provider":"email"}')`,
    [id],
  );
  const [row] = await q<{ roles: string[]; name: string }>(
    "select roles,name from public.profiles where id=$1",
    [id],
  );
  assert.deepEqual(row.roles, []);
  assert.equal(row.name, "침입자");
});
test("이메일·이름이 없는 계정도 프로필이 생기고 이름은 '사용자'로 채워진다", async () => {
  const id = "44444444-4444-4444-8444-444444444444";
  await db.query(`insert into auth.users values ($1,null,'{}','{}')`, [id]);
  const [row] = await q<{ email: string; name: string }>(
    "select email,name from public.profiles where id=$1",
    [id],
  );
  assert.equal(row.email, "");
  assert.equal(row.name, "사용자");
});

test("역할은 중복을 제거해 정렬하여 저장하고 잘못된 역할은 거절한다", async () => {
  const [row] = await q<{ roles: string[] }>(
    "select * from public.set_acadesk_user_roles($1,$2)",
    [teacherId, ["teacher", "manager", "teacher"]],
  );
  assert.deepEqual(row.roles, ["manager", "teacher"]);
  await assert.rejects(
    db.query("select public.set_acadesk_user_roles($1,$2)", [
      teacherId,
      ["admin"],
    ]),
    /INVALID_ROLE/,
  );
  await assert.rejects(
    db.query("update public.profiles set roles='{boss}' where id=$1", [teacherId]),
    { code: "23514" },
  );
  await assert.rejects(
    db.query("select public.set_acadesk_user_roles($1,$2)", [
      "99999999-9999-4999-8999-999999999999",
      ["teacher"],
    ]),
    /USER_NOT_FOUND/,
  );
});
test("마지막 원장은 역할 해제·비활성화할 수 없고, 원장이 둘이면 가능하다", async () => {
  await assert.rejects(
    db.query("select public.set_acadesk_user_roles($1,$2)", [ownerId, ["teacher"]]),
    /LAST_OWNER/,
  );
  await assert.rejects(
    db.query("select public.deactivate_acadesk_account($1)", [ownerId]),
    /LAST_OWNER/,
  );
  await db.query("select public.set_acadesk_user_roles($1,$2)", [
    teacherId,
    ["owner", "teacher"],
  ]);
  await db.query("select public.set_acadesk_user_roles($1,$2)", [
    ownerId,
    ["manager"],
  ]);
  await db.query("select public.deactivate_acadesk_account($1)", [ownerId]);
  await assert.rejects(
    db.query("select public.set_acadesk_user_roles($1,$2)", [ownerId, ["owner"]]),
    /INACTIVE_USER/,
  );
  await assert.rejects(
    db.query("select public.deactivate_acadesk_account($1)", [teacherId]),
    /LAST_OWNER/,
  );
});

test("학생 제약조건: 학년·출생연도·전화번호·이름을 검사한다", async () => {
  const insert = (grade: string, extra = "", name = "학생") =>
    db.query(
      `insert into public.students(name,school,grade${extra ? ",birth_year,parent_phone" : ""}) values ($1,'가온초',$2${extra ? "," + extra : ""})`,
      [name, grade],
    );
  await insert("초1");
  await insert("고3");
  await assert.rejects(insert("초7"), { code: "23514" });
  await assert.rejects(insert("고등"), { code: "23514" });
  await assert.rejects(insert("초3", "1800,'010-0000-0000'"), { code: "23514" });
  await assert.rejects(insert("초3", "2016,'전화번호'"), { code: "23514" });
  await assert.rejects(insert("초3", "", " "), { code: "23514" });
  const [ok] = await q<{ id: number; is_active: boolean; partner: string; pay_method: string; level: string }>(
    "insert into public.students(name,school,grade) values ('새 학생','한빛초','초4') returning id,is_active,partner,pay_method,level",
  );
  assert.ok(ok.id > 2); // DB가 ID를 생성한다(실패한 INSERT도 번호를 소비하므로 정확한 값은 검사하지 않음)
  assert.equal(ok.is_active, true);
  assert.equal(ok.partner, "");
  assert.equal(ok.pay_method, "현장결제");
  assert.equal(ok.level, "");
  // 퇴원일(left_on)은 날짜이고, 재원 중이면 비어 있다.
  const [wd] = await q<{ left_on: string | null }>(
    "update public.students set is_active=false, left_on='2026-11-10' where id=$1 returning to_char(left_on,'YYYY-MM-DD') as left_on", [ok.id],
  );
  assert.equal(wd.left_on, "2026-11-10");
});
test("반 배정: 같은 학생을 같은 반에 두 번 넣을 수 없고 학생·반 삭제 시 함께 정리된다", async () => {
  const [{ id: studentId }] = await q<{ id: number }>(
    "insert into public.students(name,school,grade) values ('학생','가온초','초3') returning id",
  );
  const [{ id: classId }] = await q<{ id: number }>(
    "insert into public.classes(name,days,start_time,room) values ('초등 A반','월/수','5:00','Library') returning id",
  );
  await db.query("insert into public.enrollments values ($1,$2)", [studentId, classId]);
  await assert.rejects(
    db.query("insert into public.enrollments values ($1,$2)", [studentId, classId]),
    { code: "23505" },
  );
  await assert.rejects(
    db.query("insert into public.enrollments values (999,$1)", [classId]),
    { code: "23503" },
  );
  await assert.rejects(
    db.query("insert into public.classes(name) values ('초등 A반')"),
    { code: "23505" },
  );
  await db.query("delete from public.classes where id=$1", [classId]);
  assert.equal((await q("select 1 from public.enrollments")).length, 0);
  assert.equal((await q("select 1 from public.students")).length, 1);
});
test("선생님 계정을 삭제해도 선생님·반·담당 연결은 남고 계정 연결만 비워진다", async () => {
  await db.query("insert into public.teachers(name,profile_id) values ('선생A',$1)", [teacherId]);
  await db.exec("insert into public.classes(name) values ('중등 A반')");
  await db.exec("insert into public.class_teachers select c.id,t.id from public.classes c,public.teachers t");
  await db.query("delete from public.profiles where id=$1", [teacherId]);
  const [row] = await q<{ profile_id: string | null }>("select profile_id from public.teachers");
  assert.equal(row.profile_id, null);
  assert.equal((await q("select 1 from public.class_teachers")).length, 1);
  // 선생님 한 명에게 계정을 두 번 연결할 수 없고, 반을 지우면 담당 연결도 함께 정리된다.
  await db.query("insert into public.teachers(name,profile_id) values ('선생B',$1)", [ownerId]);
  await assert.rejects(db.query("insert into public.teachers(name,profile_id) values ('선생C',$1)", [ownerId]), { code: "23505" });
  await db.exec("delete from public.classes");
  assert.equal((await q("select 1 from public.class_teachers")).length, 0);
});

test("updated_at 트리거가 수정 시각을 갱신한다", async () => {
  await db.exec(
    "insert into public.students(name,school,grade,updated_at) values ('학생','가온초','초3','2020-01-01')",
  );
  await db.exec("update public.students set name='수정'");
  const [row] = await q<{ updated: boolean }>(
    "select updated_at > '2021-01-01' as updated from public.students",
  );
  assert.equal(row.updated, true);
});

test("브라우저 역할(anon·authenticated)은 업무 테이블과 함수에 접근할 수 없고 service_role만 가능하다", async () => {
  await db.exec(
    "insert into public.students(name,school,grade) values ('학생','가온초','초3')",
  );
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    for (const table of ["profiles", "teachers", "students", "classes", "enrollments", "class_teachers", "books", "class_books", "handouts", "exam_schedules", "tuition_rates", "invoices", "invoice_items", "message_templates", "student_snapshots", "tt_rows", "tt_cells", "timetable_baseline", "progress_records", "billing_settings", "book_prices"])
      await assert.rejects(db.query(`select * from public.${table}`), {
        code: "42501",
      });
    await assert.rejects(
      db.query("select public.set_acadesk_user_roles($1,$2)", [teacherId, ["owner"]]),
      { code: "42501" },
    );
    await assert.rejects(db.query("select * from public.take_acadesk_snapshot($1)", [ownerId]), { code: "42501" });
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  assert.equal((await q("select * from public.students")).length, 1);
  await db.query("select public.set_acadesk_user_roles($1,$2)", [teacherId, ["teacher"]]);
  await db.exec("reset role");
});

test("v1 DB(학생·반만 있던 구조)를 v2로 올려도 데이터가 보존되고 예전 열이 새 열로 옮겨진다", async () => {
  const old = new PGlite();
  const pid = "66666666-6666-4666-8666-666666666666";
  try {
    await old.exec(authBootstrap);
    await old.query(`insert into auth.users values ($1,'t@example.test','{"name":"담당 선생"}','{}')`, [pid]);
    await old.exec(schemaV1);
    await old.exec(seedV1);
    await old.query("update public.classes set teacher_id=$1 where name='중등 A반'", [pid]);
    const before = await old.query<{ n: number }>("select count(*)::int n from public.students where uses_gyeoljae");
    const partnersBefore = await old.query<{ n: number }>("select count(*)::int n from public.students where is_partner");
    await old.exec(schema);
    await old.exec(schema); // 재실행해도 그대로
    const cols = await old.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema='public' and table_name in ('students','classes')",
    );
    const names = cols.rows.map((r) => r.column_name);
    for (const gone of ["uses_gyeoljae", "is_partner", "teacher_id"]) assert.ok(!names.includes(gone), gone);
    for (const added of ["pay_method", "partner", "level", "attend_days", "days", "start_time", "room"]) assert.ok(names.includes(added), added);
    const gj = await old.query<{ n: number }>("select count(*)::int n from public.students where pay_method='결제선생'");
    assert.equal(gj.rows[0].n, before.rows[0].n);
    const pt = await old.query<{ n: number }>("select count(*)::int n from public.students where partner='싹수학'");
    assert.equal(pt.rows[0].n, partnersBefore.rows[0].n);
    assert.equal((await old.query("select 1 from public.students")).rows.length, 40);
    assert.equal((await old.query("select 1 from public.enrollments")).rows.length, 40);
    // 담당 선생 계정은 선생님 행과 담당 연결로 옮겨진다.
    const t = await old.query<{ name: string; title: string; cname: string }>(
      "select t.name,t.title,c.name cname from public.teachers t join public.class_teachers ct on ct.teacher_id=t.id join public.classes c on c.id=ct.class_id",
    );
    assert.deepEqual(t.rows, [{ name: "담당 선생", title: "선생님", cname: "중등 A반" }]);
  } finally {
    await old.close();
  }
});

test("학생·반 추가 제약: 제휴·결제수단·수준·요일·시간 형식을 검사한다", async () => {
  const ins = (extra: string) => db.exec(`insert into public.students(name,school,grade,${extra.split("=")[0]}) values ('학생','가온초','초3',${extra.split("=")[1]})`);
  await ins("partner='형제자매'");
  await ins("pay_method='계좌이체'");
  await ins("level='hi'");
  await ins("attend_days='월/수'");
  for (const bad of ["partner='친구'", "pay_method='현금'", "level='top'", "attend_days='월수'", "attend_days='월/'", "attend_days='mon'"])
    await assert.rejects(ins(bad), { code: "23514" }, bad);
  await db.exec("insert into public.classes(name,days,start_time,room) values ('A','월/수','5:00','Library'),('B','','','')");
  for (const bad of ["days='수/월/x'", "start_time='5시'", "start_time='5:0'"])
    await assert.rejects(db.exec(`insert into public.classes(name,${bad.split("=")[0]}) values ('C',${bad.split("=")[1]})`), { code: "23514" }, bad);
});

test("교재·배부·시험 일정·교육비 제약", async () => {
  await db.exec("insert into public.books(name,price,grade) values ('문법책',12000,1)");
  await assert.rejects(db.exec("insert into public.books(name,price) values ('책',-1)"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.books(name,kind) values ('책','기타')"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.books(name,grade) values ('책',7)"), { code: "23514" });
  await db.exec("insert into public.students(name,school,grade) values ('학생','가온초','초3')");
  await db.exec("insert into public.handouts(student_id,book_id) values (1,1)");
  await assert.rejects(db.exec("insert into public.handouts(student_id,book_id) values (1,1)"), { code: "23505" });
  await db.exec("insert into public.handouts(student_id,book_id,context,done,done_at) values (1,1,'exam',true,now())");
  await assert.rejects(db.exec("insert into public.handouts(student_id,book_id,context) values (1,1,'etc')"), { code: "23514" });
  await db.exec("delete from public.books");
  assert.equal((await q("select 1 from public.handouts")).length, 0);

  const T = "academic_year,semester,exam_kind";
  await db.exec(`insert into public.exam_schedules(school,grade,${T},start_date,end_date,english_date) values ('별빛중','중1',2026,2,'기말','2026-12-07','2026-12-09','2026-12-08')`);
  const exam = (g: string, s: string, e: string, eng: string, term = "2026,2,'기말'") =>
    db.exec(`insert into public.exam_schedules(school,grade,${T},start_date,end_date,english_date) values ('새봄중','${g}',${term},'${s}','${e}',${eng})`);
  await assert.rejects(exam("중1", "2026-12-07", "2026-12-06", "null"), { code: "23514" }); // 끝이 시작보다 앞
  await assert.rejects(exam("중1", "2026-12-07", "2026-12-09", "'2026-12-20'"), { code: "23514" }); // 영어 시험일이 기간 밖
  await assert.rejects(exam("중4", "2026-12-07", "2026-12-09", "null"), { code: "23514" });
  await assert.rejects(exam("중1", "2026-12-07", "2027-02-20", "null"), { code: "23514" }); // 30일 초과
  await assert.rejects(exam("중1", "2026-12-07", "2026-12-09", "null", "2026,3,'기말'"), { code: "23514" }); // 학기는 1·2
  await assert.rejects(exam("중1", "2026-12-07", "2026-12-09", "null", "2026,2,'모의'"), { code: "23514" }); // 중간·기말만
  await assert.rejects(exam("중1", "2026-12-07", "2026-12-09", "null", "1999,2,'기말'"), { code: "23514" });
  await assert.rejects(
    db.exec(`insert into public.exam_schedules(school,grade,${T},start_date,end_date) values ('별빛중','중1',2026,2,'기말','2026-12-10','2026-12-11')`),
    { code: "23505" }, // 같은 학교·학년·학기·종류는 하나만
  );
  await exam("중1", "2026-12-07", "2026-12-09", "null");
  // 같은 학교·학년이라도 다른 학기·종류는 이력으로 함께 남는다.
  await exam("중1", "2026-04-27", "2026-04-29", "null", "2026,1,'중간'");
  await exam("중1", "2026-06-29", "2026-07-01", "null", "2026,1,'기말'");
  assert.equal((await q("select 1 from public.exam_schedules where school='새봄중' and grade='중1'")).length, 3);

  await db.exec("insert into public.tuition_rates values ('고등',390000)");
  await assert.rejects(db.exec("insert into public.tuition_rates values ('대학생',1)"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.tuition_rates values ('고1·고2',1)"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.tuition_rates values ('초등',-5)"), { code: "23514" });
});

test("청구서: 교육비·교재비는 달마다 하나, 기타 청구는 여러 개이고 수납에는 수납일이 필요하며 항목은 함께 삭제된다", async () => {
  await db.exec("insert into public.students(name,school,grade) values ('학생','가온초','초3')");
  await db.exec("insert into public.invoices(student_id,month,kind,amount) values (1,'2026-12','edu',280000),(1,'2026-12','book',23000)");
  await assert.rejects(db.exec("insert into public.invoices(student_id,month,kind,amount) values (1,'2026-12','edu',1)"), { code: "23505" });
  await assert.rejects(db.exec("insert into public.invoices(student_id,month,kind) values (1,'2026-13','edu')"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.invoices(student_id,month,kind) values (1,'2027-01','tuition')"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.invoices(student_id,month,kind,amount) values (1,'2027-01','edu',-1)"), { code: "23514" });
  await assert.rejects(db.exec("update public.invoices set status='paid' where kind='edu'"), { code: "23514" }); // 수납일 없음
  await assert.rejects(db.exec("update public.invoices set paid_on='2026-12-02' where kind='edu'"), { code: "23514" }); // 상태가 미납
  await db.exec("update public.invoices set status='paid',paid_on='2026-12-02',via='앱카드' where kind='edu'");
  // 기타 청구는 항목 이름과 1원 이상 금액이 있어야 하고 한 달에 여러 개 둘 수 있다.
  await db.exec("insert into public.invoices(student_id,month,kind,label,amount) values (1,'2026-12','extra','특강비',50000),(1,'2026-12','extra','모의고사비',20000)");
  await assert.rejects(db.exec("insert into public.invoices(student_id,month,kind,amount) values (1,'2026-12','extra',1000)"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.invoices(student_id,month,kind,label,amount) values (1,'2026-12','extra','특강비',0)"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.invoices(student_id,month,kind,label,amount) values (1,'2027-01','edu','이름',1)"), { code: "23514" });
  await db.exec("insert into public.invoice_items(invoice_id,label,amount) values (2,'교재 A',12000),(2,'교재 B',11000)");
  await assert.rejects(db.exec("insert into public.invoice_items(invoice_id,label,amount) values (2,' ',1)"), { code: "23514" });
  // 수납 설정은 한 줄뿐이고 값 범위를 지킨다.
  assert.equal((await q("select 1 from public.billing_settings")).length, 1);
  await assert.rejects(db.exec("insert into public.billing_settings(id) values (2)"), { code: "23514" });
  await assert.rejects(db.exec("update public.billing_settings set due_days=3"), { code: "23514" });
  await assert.rejects(db.exec("update public.billing_settings set discount_rate=101"), { code: "23514" });
  await assert.rejects(db.exec("update public.billing_settings set billing_start='2026-13'"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.book_prices values ('교재',0)"), { code: "23514" });
  await db.exec("delete from public.students");
  assert.equal((await q("select 1 from public.invoices")).length, 0);
  assert.equal((await q("select 1 from public.invoice_items")).length, 0);
  await db.exec("insert into public.message_templates values ('edu','본문')");
  await assert.rejects(db.exec("insert into public.message_templates values ('etc','본문')"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.message_templates values ('book','  ')"), { code: "23514" });
});

test("수납 v2 구조(납부 시각·결제 방법·옛 학년 묶음)에서 올리면 기존 청구서와 교육비 표가 새 구조로 옮겨진다", async () => {
  const old = new PGlite();
  try {
    await old.exec(authBootstrap);
    await old.exec(schema);
    // 새 구조를 v2 모양으로 되돌려 옛 DB를 흉내 냅니다.
    await old.exec(`
      drop index public.acadesk_invoices_one;
      alter table public.invoices drop constraint acadesk_invoice_values;
      alter table public.invoices drop column label, drop column custom, drop column discount, drop column paid_on, drop column via;
      alter table public.invoices add column paid_at timestamptz, add column paid_method text not null default '' check (paid_method in ('','결제선생','현장결제','계좌이체'));
      alter table public.invoices add constraint invoices_kind_check check (kind in ('edu','book'));
      alter table public.invoices add constraint invoices_student_id_month_kind_key unique (student_id,month,kind);
      alter table public.invoices add constraint acadesk_invoice_paid check (status='unpaid' or paid_at is not null);
      alter table public.tuition_rates drop constraint acadesk_tuition_group;
      delete from public.tuition_rates;
      alter table public.tuition_rates add constraint tuition_rates_grade_group_check check (grade_group in ('초·중1','중2·중3','고1·고2','고3'));
      insert into public.tuition_rates values ('초·중1',280000),('고3',380000);
      insert into public.students(name,school,grade) values ('옛학생','가온초','초3');
      insert into public.invoices(student_id,month,kind,amount,status,paid_at,paid_method) values
        (1,'2026-11','edu',280000,'paid','2026-11-02 00:30:00+09','계좌이체'),(1,'2026-12','edu',280000,'unpaid',null,'');
    `);
    await old.exec(schema);
    const inv = (await old.query<{ month: string; status: string; paid_on: string | null }>(
      "select month,status,to_char(paid_on,'YYYY-MM-DD') as paid_on from public.invoices order by month")).rows;
    assert.deepEqual(inv, [{ month: "2026-11", status: "paid", paid_on: "2026-11-02" }, { month: "2026-12", status: "unpaid", paid_on: null }]);
    const rates = (await old.query<{ grade_group: string }>("select grade_group from public.tuition_rates order by grade_group")).rows.map((r) => r.grade_group);
    assert.deepEqual(rates, ["고등", "중1·중2", "중3", "초등"]);
    // 새 구조의 제약이 다시 걸려 있다.
    await assert.rejects(old.exec("insert into public.invoices(student_id,month,kind,label,amount) values (1,'2026-12','extra','',100)"), { code: "23514" });
    await old.exec("insert into public.invoices(student_id,month,kind,label,amount) values (1,'2026-12','extra','특강비',100),(1,'2026-12','extra','시험대비비',200)");
  } finally {
    await old.close();
  }
});

test("시험 일정: 학교×학년당 한 줄이던 예전 구조에서 올리면 기존 일정에 학년도·학기·종류가 채워진다", async () => {
  const old = new PGlite();
  try {
    await old.exec(authBootstrap);
    await old.exec(schema);
    // 예전 구조를 흉내 낸다: 새 열·제약을 걷어내고 학교×학년 유일 제약을 되돌린다.
    await old.exec(`alter table public.exam_schedules drop constraint acadesk_exam_unique, drop constraint acadesk_exam_term,
      drop column academic_year, drop column semester, drop column exam_kind;
      alter table public.exam_schedules add constraint exam_schedules_school_grade_key unique (school, grade);
      insert into public.exam_schedules(school,grade,start_date,end_date) values
        ('별빛중','중1','2026-12-07','2026-12-09'), ('별빛중','중2','2027-01-05','2027-01-07'),
        ('새봄중','중3','2026-04-27','2026-04-29'), ('다산고','고1','2026-07-01','2026-07-03');`);
    await old.exec(schema);
    await old.exec(schema); // 다시 실행해도 그대로
    const rows = await old.query<{ school: string; academic_year: number; semester: number; exam_kind: string }>(
      "select school,academic_year,semester,exam_kind from public.exam_schedules order by id");
    assert.deepEqual(rows.rows, [
      { school: "별빛중", academic_year: 2026, semester: 2, exam_kind: "기말" },
      { school: "별빛중", academic_year: 2026, semester: 2, exam_kind: "기말" }, // 1월 시험은 전 학년도 2학기
      { school: "새봄중", academic_year: 2026, semester: 1, exam_kind: "중간" },
      { school: "다산고", academic_year: 2026, semester: 1, exam_kind: "기말" },
    ]);
    await old.exec("insert into public.exam_schedules(school,grade,academic_year,semester,exam_kind,start_date,end_date) values ('별빛중','중1',2027,1,'중간','2027-04-26','2027-04-28')");
    await assert.rejects(old.exec("insert into public.exam_schedules(school,grade,academic_year,semester,exam_kind,start_date,end_date) values ('별빛중','중1',2027,1,'중간','2027-04-26','2027-04-28')"), { code: "23505" });
  } finally {
    await old.close();
  }
});

test("월별 스냅샷: 재원생 전체와 반·담당 선생님을 담고, 이번 달은 덮어쓰며 지난달은 잠긴다", async () => {
  await db.exec(seed);
  await db.exec("update public.students set is_active=false where id=1"); // 퇴원생은 명단에서 빠진다
  const first = await q<{ month: string; student_count: number; source: string }>("select * from public.take_acadesk_snapshot($1)", [ownerId]);
  assert.equal(first.length, 1);
  assert.equal(first[0].student_count, 39);
  assert.match(first[0].month, /^\d{4}-\d{2}$/);
  const [snap] = await q<{ students: Record<string, unknown>[]; taken_by: string }>("select students,taken_by from public.student_snapshots");
  assert.equal(snap.taken_by, ownerId);
  const one = snap.students[0] as { name: string; parentPhone: string; payMethod: string; classes: { name: string; teachers: string[] }[] };
  // 이름·전화·수납·반 정보가 모두 들어 있다.
  for (const key of ["id", "name", "school", "grade", "birthYear", "studentPhone", "parentPhone", "attendDays", "partner", "family", "level", "payMethod", "payTel", "classes"])
    assert.ok(key in one, key);
  assert.equal(one.classes.length, 1);
  assert.ok(one.classes[0].teachers.length >= 1);
  assert.ok(snap.students.every((x) => (x as { id: number }).id !== 1));

  // 학생 정보가 바뀌어도 이미 저장한 스냅샷은 그대로이고, 이번 달에 다시 저장하면 덮어쓴다(행은 하나).
  await db.exec("update public.students set name='바뀐 이름', is_active=true where id=1");
  assert.ok(!JSON.stringify((await q<{ students: unknown }>("select students from public.student_snapshots"))[0].students).includes("바뀐 이름"));
  const again = await q<{ student_count: number; source: string }>("select * from public.take_acadesk_snapshot($1,'auto')", [ownerId]);
  assert.equal(again[0].student_count, 40);
  assert.equal(again[0].source, "auto");
  assert.equal((await q("select 1 from public.student_snapshots")).length, 1);

  // 지난달 스냅샷은 수정·삭제할 수 없다(service_role도 마찬가지). 입력(insert)은 가능하다.
  await db.exec("insert into public.student_snapshots(month,student_count,students) values ('2000-01',0,'[]')");
  await assert.rejects(db.exec("update public.student_snapshots set student_count=5 where month='2000-01'"), { code: "23514" });
  await assert.rejects(db.exec("delete from public.student_snapshots where month='2000-01'"), { code: "23514" });
  assert.equal((await q("select 1 from public.student_snapshots where month='2000-01'")).length, 1);
  await assert.rejects(db.exec("insert into public.student_snapshots(month,student_count,students) values ('2026-13',0,'[]')"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.student_snapshots(month,student_count,students) values ('2026-05',0,'{}')"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.student_snapshots(month,student_count,students,source) values ('2026-05',0,'[]','x')"), { code: "23514" });
  // 저장한 사람 계정을 지워도 스냅샷은 남는다.
  await db.query("delete from auth.users where id=$1", [ownerId]);
  assert.equal((await q("select 1 from public.student_snapshots")).length, 2);
});

test("교재·배부 확장(v3): 내신 명단은 학기마다 따로 기록되고 일반 배부에는 학기 값이 없다", async () => {
  await db.exec("insert into public.books(name,series,term,grade,level) values ('내신콘서트 중1 2학기 통합본','내신콘서트',2,1,'중등')");
  await assert.rejects(db.exec("insert into public.books(name,term) values ('책',3)"), { code: "23514" });
  await assert.rejects(db.exec("insert into public.books(name) values ('내신콘서트 중1 2학기 통합본')"), { code: "23505" }); // 이름은 하나만
  await db.exec("insert into public.students(name,school,grade) values ('학생','가온중','중1')");
  const exam = (term: string, cat = "문법") =>
    db.exec(`insert into public.handouts(student_id,book_id,context,term_key,category) values (1,1,'exam','${term}','${cat}')`);
  await exam("2026-2-중간");
  await exam("2026-2-기말"); // 같은 학생·교재라도 학기가 다르면 따로 남는다
  await assert.rejects(exam("2026-2-기말"), { code: "23505" });
  await assert.rejects(db.exec("insert into public.handouts(student_id,book_id,context,term_key) values (1,1,'regular','2026-2-기말')"), { code: "23514" });
  await db.exec("insert into public.handouts(student_id,book_id,context) values (1,1,'regular')");
  await db.exec("insert into public.classes(name) values ('반')");
  await db.exec("insert into public.class_books(class_id,book_id,position) values (1,1,2)");
  assert.equal((await q<{ position: number }>("select position from public.class_books"))[0].position, 2);
});

// v4(시간표) 블록을 뺀 예전 스키마를 흉내 냅니다.
function withoutV4(sql: string) {
  const a = sql.indexOf("-- ── v4: 시간표"), b = sql.indexOf("-- ── 시험 일정(내신) ──");
  const cut = a >= 0 ? sql.slice(0, a) + sql.slice(b) : sql;
  return cut.replace(",'tt_rows','tt_cells','timetable_baseline','progress_records'", "").replace(",public.tt_rows_id_seq,public.tt_cells_id_seq", "");
}

test("v2 DB(배부 기본키가 학생·교재·구분)를 v3로 올려도 기존 배부 기록이 보존된다", async () => {
  const start = schema.indexOf("-- ── v3: 교재·배부 확장 ──");
  const end = schema.indexOf("-- ── v4: 시간표");
  assert.ok(start > 0 && end > start);
  const old = new PGlite();
  try {
    await old.exec(authBootstrap);
    await old.exec(withoutV4(schema.slice(0, start) + schema.slice(end))); // v3 블록이 없던 구조
    await old.exec(`insert into public.students(name,school,grade) values ('학생','가온중','중1');
      insert into public.books(name) values ('책'),('책 둘');
      insert into public.handouts(student_id,book_id,context,done) values (1,1,'regular',true),(1,1,'exam',false);`);
    await old.exec(schema); // 업그레이드(재실행)
    await old.exec(schema); // 한 번 더 실행해도 같은 결과
    const rows = (await old.query<{ done: boolean; context: string; term_key: string }>(
      "select done,context,term_key from public.handouts order by context")).rows;
    assert.deepEqual(rows.map((r) => [r.context, r.done, r.term_key]), [["exam", false, ""], ["regular", true, ""]]);
    await old.exec("insert into public.handouts(student_id,book_id,context,term_key) values (1,1,'exam','2026-2-기말')");
    const pk = (await old.query<{ n: number }>(
      "select array_length(conkey,1) n from pg_constraint where conname='handouts_pkey'")).rows[0].n;
    assert.equal(pk, 4);
  } finally {
    await old.close();
  }
});

test("v3 DB에 시간표(v4)를 올려도 기존 반·수강 기록이 보존되고, 재실행해도 같다", async () => {
  const old = new PGlite();
  try {
    await old.exec(authBootstrap);
    await old.exec(withoutV4(schema));
    await old.exec(`insert into public.students(name,school,grade) values ('학생','가온중','중1');
      insert into public.classes(name,days,start_time,room) values ('A','월/수','5:00','Library');
      insert into public.enrollments(student_id,class_id) values (1,1);`);
    await old.exec(schema);
    await old.exec(schema);
    const e = (await old.query<{ cell_id: number | null; tag: string }>("select cell_id,tag from public.enrollments")).rows;
    assert.deepEqual(e, [{ cell_id: null, tag: "" }]);
    const c = (await old.query<{ position: number }>("select position from public.classes")).rows;
    assert.equal(c[0].position, 0);
    await old.exec("insert into public.tt_rows(days,label) values ('월/수','5:00'); insert into public.tt_cells(row_id,class_id) values (1,1); update public.enrollments set cell_id=1, tag='수만'");
    await assert.rejects(old.exec("update public.enrollments set tag='아무거나'"), { code: "23514" });
    await assert.rejects(old.exec("insert into public.tt_rows(days,label) values ('x','')"), { code: "23514" });
    await assert.rejects(old.exec("insert into public.tt_cells(row_id,class_id) values (1,1)"), { code: "23505" });
    await old.exec("delete from public.tt_rows"); // 줄을 지워도 학생은 남고 자리만 비워진다
    assert.equal((await old.query("select 1 from public.enrollments where cell_id is null")).rows.length, 1);
  } finally {
    await old.close();
  }
});
