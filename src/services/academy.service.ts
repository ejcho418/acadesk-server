import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { AcademyRow } from "../types/database.types";
import HttpError from "../utils/httpError";
import { intField, objectBody, phoneField, stringList, textField } from "../utils/input";

function must<T>(res: { data: T; error: unknown }): T {
  if (res.error) throwDatabaseError(res.error as never);
  return res.data;
}

const distinct = (list: (string | null | undefined)[]) => [...new Set(list.map((x) => (x ?? "").trim()).filter(Boolean))];

// 학원 설정 한 줄 + 교재 기준 목록(사이트·출판사는 아직 정하지 않았다면 이미 등록된 교재에서 모읍니다).
export async function getAcademy() {
  const db = getSupabase();
  const row = must(await db.from("academy_settings").select("*").eq("id", 1).maybeSingle()) as AcademyRow | null;
  if (!row) throw new HttpError(503, "학원 설정이 아직 만들어지지 않았습니다. 스키마를 다시 실행해 주세요.");
  let sites = row.book_sites, pubs = row.book_publishers;
  if (!sites.length || !pubs.length) {
    const books = must(await db.from("books").select("kind,source,publisher")) ?? [];
    if (!sites.length) sites = distinct(books.map((b) => b.source));
    if (!pubs.length) pubs = distinct(books.filter((b) => b.kind === "사이트교재").map((b) => b.publisher));
  }
  return {
    name: row.name, tel: row.tel, biz: row.biz, addr: row.addr, logo: row.logo,
    academicYear: row.academic_year, termMonth: row.term_month,
    rooms: row.rooms, daySets: row.day_sets, slots: row.slots,
    bookSites: sites, bookPublishers: pubs, bookTypes: row.book_types,
  };
}

const list = (value: unknown, field: string, max: number, len: number) => {
  const items = stringList(value, field, max, len);
  if (new Set(items).size !== items.length) throw new HttpError(400, `'${field}'에 같은 이름이 두 번 들어 있어요.`);
  return items;
};

export async function updateAcademy(value: unknown) {
  const input = objectBody(value);
  const patch: Partial<AcademyRow> = {};
  if (input.name !== undefined) patch.name = textField(input.name, "name", false, 80);
  if (input.tel !== undefined) patch.tel = phoneField(input.tel, "tel");
  if (input.biz !== undefined) {
    const biz = textField(input.biz, "biz", false, 12);
    if (!/^[0-9-]*$/.test(biz)) throw new HttpError(400, "'biz'는 숫자와 -만 입력할 수 있습니다.");
    patch.biz = biz;
  }
  if (input.addr !== undefined) patch.addr = textField(input.addr, "addr", false, 200);
  if (input.logo !== undefined) {
    if (typeof input.logo !== "string" || input.logo.length > 400_000 || (input.logo !== "" && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(input.logo)))
      throw new HttpError(400, "로고는 400KB 이하의 PNG·JPG·WEBP 이미지여야 합니다.");
    patch.logo = input.logo;
  }
  if (input.academicYear !== undefined) patch.academic_year = intField(input.academicYear, "academicYear", 2000, 2100);
  if (input.termMonth !== undefined) {
    if (input.termMonth !== 3 && input.termMonth !== 9) throw new HttpError(400, "'termMonth'는 3 또는 9여야 합니다.");
    patch.term_month = input.termMonth;
  }
  if (input.rooms !== undefined) patch.rooms = list(input.rooms, "rooms", 30, 30);
  if (input.daySets !== undefined) patch.day_sets = list(input.daySets, "daySets", 30, 10);
  if (input.slots !== undefined) {
    const slots = list(input.slots, "slots", 40, 5);
    if (slots.some((t) => !/^\d{1,2}:\d{2}$/.test(t))) throw new HttpError(400, "시작 시간은 3:30처럼 적어 주세요.");
    patch.slots = slots;
  }
  if (input.bookSites !== undefined) patch.book_sites = list(input.bookSites, "bookSites", 60, 40);
  if (input.bookPublishers !== undefined) patch.book_publishers = list(input.bookPublishers, "bookPublishers", 100, 40);
  if (input.bookTypes !== undefined) {
    const types = list(input.bookTypes, "bookTypes", 60, 20);
    if (!types.length) throw new HttpError(400, "교재 종류는 하나 이상 있어야 합니다.");
    patch.book_types = types;
  }
  if (Object.keys(patch).length) {
    const res = await getSupabase().from("academy_settings").upsert({ id: 1, ...patch }, { onConflict: "id" });
    if (res.error) throwDatabaseError(res.error);
  }
  return getAcademy();
}

const NEXT: Record<string, string> = {
  초1: "초2", 초2: "초3", 초3: "초4", 초4: "초5", 초5: "초6", 초6: "중1",
  중1: "중2", 중2: "중3", 중3: "고1", 고1: "고2", 고2: "고3", 고3: "졸업",
};

// 학년 올리기 미리보기: 재원생마다 다음 학년(고3은 졸업)을 보여 줍니다.
export async function promotePreview() {
  const db = getSupabase();
  const year = (must(await db.from("academy_settings").select("academic_year").eq("id", 1).maybeSingle()) as { academic_year: number } | null)?.academic_year;
  if (!year) throw new HttpError(503, "학원 설정이 아직 만들어지지 않았습니다.");
  const rows = (must(await db.from("students").select("id,name,school,grade").eq("is_active", true).order("id")) ?? [])
    .map((s) => ({ id: s.id, name: s.name, school: s.school, grade: s.grade, to: NEXT[s.grade] ?? s.grade }));
  return { year, rows, graduating: rows.filter((r) => r.to === "졸업").length };
}

// 학년 올리기 적용: 학년도 값이 지금 학년도와 같을 때만 한 번 실행되고, 끝나면 학년도가 하나 올라갑니다.
export async function promoteApply(value: unknown) {
  const input = objectBody(value);
  const year = intField(input.year, "year", 2000, 2100);
  const res = await getSupabase().rpc("promote_acadesk_students", { p_year: year });
  if (res.error) throwDatabaseError(res.error);
  const r = res.data?.[0] ?? { promoted: 0, graduated: 0 };
  return { year: year + 1, promoted: r.promoted, graduated: r.graduated };
}
