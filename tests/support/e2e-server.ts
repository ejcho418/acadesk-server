import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createFakeSupabase } from "./pgliteSupabase";

// 브라우저 화면 점검용 서버: 진짜 서버 코드 + PGlite(진짜 Postgres) + 더미 시드를 띄웁니다. (npx tsx tests/support/e2e-server.ts)
// 토큰은 owner / manager / teacher 세 가지입니다. 실제 학생 정보는 들어 있지 않습니다.
const read = (f: string) => readFileSync(path.join(__dirname, "../../supabase", f), "utf8");
const ID = { owner: "11111111-1111-4111-8111-111111111111", manager: "22222222-2222-4222-8222-222222222222", teacher: "33333333-3333-4333-8333-333333333333" };

async function main() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,raw_app_meta_data jsonb); create table auth.sessions(id uuid primary key default gen_random_uuid(),user_id uuid,created_at timestamptz default now(),refreshed_at timestamp,not_after timestamptz,user_agent text,ip inet);`);
  await db.exec(read("schema.sql"));
  for (const [k, id] of Object.entries(ID)) await db.query("insert into auth.users values ($1,$2,$3,'{}')", [id, `${k}@example.test`, JSON.stringify({ name: { owner: "김원장", manager: "박실장", teacher: "이선생" }[k] })]);
  await db.query("select public.set_acadesk_user_roles($1,$2)", [ID.owner, ["owner"]]);
  await db.query("select public.set_acadesk_user_roles($1,$2)", [ID.manager, ["manager"]]);
  await db.query("select public.set_acadesk_user_roles($1,$2)", [ID.teacher, ["teacher"]]);
  // 가입 승인 대기(권한 없음) 화면 점검용 더미 계정
  await db.query("insert into auth.users values ($1,$2,$3,'{}')", ["44444444-4444-4444-8444-444444444444", "pending@example.test", JSON.stringify({ name: "대기자" })]);
  // 로그인된 기기 목록 점검용 세션(모든 계정에 Windows·iPhone 두 대)
  await db.exec(`insert into auth.sessions(user_id,created_at,refreshed_at,user_agent,ip)
    select id, now() - interval '5 days', now() - interval '2 hours', 'Mozilla/5.0 (Windows NT 10.0; Win64) Chrome/120.0 Safari/537.36', '203.0.113.7' from auth.users;
    insert into auth.sessions(user_id,created_at,refreshed_at,user_agent,ip)
    select id, now() - interval '9 days', now() - interval '2 days', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17) Version/17.0 Safari/604.1', '198.51.100.20' from auth.users;`);
  await db.exec(read("seed.sql"));
  await db.exec(`update public.teachers set profile_id='${ID.teacher}' where name='선생B';
    update public.teachers set profile_id='${ID.manager}' where name='실장';
    insert into public.books(name,series,kind,source,type,level,grade,term,price) values
      ('내신콘서트 중1 2학기 통합본','내신콘서트','정규발행교재','내신콘서트','문법','중등',1,2,28000),
      ('내신콘서트 중2 2학기 통합본','내신콘서트','정규발행교재','내신콘서트','문법','중등',2,2,28000),
      ('특급기출','','정규발행교재','특급기출','기출·예상','',null,null,25000);
    insert into public.books(name,kind,source,publisher,type,level,grade,range_text,year,month) values
      ('위메북 고1 모의고사 2025년 9월 변형문제','사이트교재','위메북','모의고사','변형문제','고등',1,'변형문제',2025,9),
      ('족보닷컴 중1 동아(윤) 최다빈출','사이트교재','족보닷컴','동아(윤)','최다빈출','중등',1,'최다빈출',null,null),
      ('이그잼포유 고1 천재(조) 분석지','사이트교재','이그잼포유','천재(조)','분석지','고등',1,'분석지',null,null);
    insert into public.handouts(student_id,book_id,context,term_key,category,done)
    select s.id,b.id,'exam','2026-2-기말',v.cat,(s.id % 2 = 0) from public.students s
      join (values ('내신콘서트 중1 2학기 통합본','문법'),('특급기출','기출·예상')) v(bn,cat) on true
      join public.books b on b.name=v.bn where s.school='별빛중' and s.grade='중1';
    insert into public.handouts(student_id,book_id,context,term_key,category,done)
    select s.id,b.id,'regular','','',(s.id % 2 = 0) from public.students s join public.books b on b.name='특급기출' where s.is_active;
    insert into public.handouts(student_id,book_id,context,term_key,category,done)
    select s.id,b.id,'exam','2026-2-중간','문법',true from public.students s join public.books b on b.name='내신콘서트 중1 2학기 통합본' where s.school='별빛중' and s.grade='중1';`);
  const tokens = Object.fromEntries(Object.entries(ID).map(([k, id]) => [k, { id, email: `${k}@example.test` }]));
  const sbPath = require.resolve("../../src/config/supabase");
  const actual = require(sbPath);
  const fake = createFakeSupabase(db, tokens);
  require.cache[sbPath] = { id: sbPath, filename: sbPath, loaded: true, exports: { ...actual, getSupabase: () => fake } } as unknown as NodeJS.Module;
  process.env.CLIENT_URL = "*";
  const { default: createApp } = require("../../src/app");
  const port = Number(process.env.PORT ?? 8787);
  createApp().listen(port, "127.0.0.1", () => console.log(`e2e api on ${port}`));
}
void main();
