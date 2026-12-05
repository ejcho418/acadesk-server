import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { AppUser } from "../types/auth.types";
import type { BookInsert, BookRow } from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  booleanField,
  choiceField,
  intField,
  numericId,
  objectBody,
  queryText,
  textField,
} from "../utils/input";
import { canSeePayment } from "./access";

export const LOCATIONS = ["마이박스 개인", "마이박스 공유", "로컬 하드"] as const;
export const KINDS = ["정규발행교재", "사이트교재"] as const;
const LEVELS = ["", "초등", "중등", "고등"] as const;

export function bookResponse(row: BookRow, withPrice = true) {
  const base = {
    id: row.id,
    name: row.name,
    kind: row.kind,
    source: row.source,
    publisher: row.publisher,
    type: row.type,
    level: row.level,
    grade: row.grade ?? 0, // 0은 학년 구분 없음
    range: row.range_text,
    year: row.year,
    month: row.month,
    paperCount: row.paper_count,
    hasPdf: row.has_pdf,
    memo: row.memo,
    units: row.units ?? [],
    locations: row.locations ?? [],
    locationNote: row.location_note ?? "",
    series: row.series,
    term: row.term,
    isActive: row.is_active,
    updatedAt: row.updated_at,
  };
  // 교재 가격은 수납 정보라서 선생에게는 내려보내지 않습니다.
  return withPrice ? { ...base, price: row.price } : base;
}

// 사이트교재 이름은 사이트·학년·출판사·(시행 연월)·범위를 이어 붙여 만듭니다. 예) "위메북 고1 모의고사 2025년 9월 변형문제"
export function siteBookName(b: {
  source: string;
  level: string;
  grade: number | null;
  publisher: string;
  year: number | null;
  month: number | null;
  range_text: string;
  type?: string;
}) {
  const grade = b.grade ? (b.level === "중등" ? "중" : "고") + b.grade : "";
  const mock = b.year && b.month ? `${b.year}년 ${b.month}월` : "";
  return [b.source, grade, b.publisher, mock, b.range_text || b.type].filter(Boolean).join(" ");
}

function nullableGrade(value: unknown): number | null {
  const grade = intField(value, "grade", 0, 6);
  return grade === 0 ? null : grade;
}
function nullableYm(value: unknown, field: string, min: number, max: number): number | null {
  return value === null || value === "" ? null : intField(value, field, min, max);
}

// 요청 본문에서 허용한 필드만 복사합니다(is_active는 삭제·복구 전용이라 받지 않습니다).
function bookFields(input: Record<string, unknown>, partial: boolean, allowPrice: boolean) {
  const f: Partial<BookInsert> = {};
  const has = (key: string) => input[key] !== undefined;
  if (!partial || has("kind")) f.kind = choiceField(input.kind, "kind", KINDS);
  if (has("name")) f.name = textField(input.name, "name", true, 120);
  if (has("source")) f.source = textField(input.source, "source", false, 80);
  if (has("publisher")) f.publisher = textField(input.publisher, "publisher", false, 80);
  if (has("type")) f.type = textField(input.type, "type", false, 40);
  if (has("level")) f.level = choiceField(input.level, "level", LEVELS);
  if (has("grade")) f.grade = nullableGrade(input.grade);
  if (has("range")) f.range_text = textField(input.range, "range", false, 120);
  if (has("year")) f.year = nullableYm(input.year, "year", 2000, 2100);
  if (has("month")) f.month = nullableYm(input.month, "month", 1, 12);
  if (has("paperCount")) f.paper_count = intField(input.paperCount, "paperCount", 0, 9999);
  if (has("hasPdf")) f.has_pdf = booleanField(input.hasPdf, "hasPdf");
  if (has("memo")) f.memo = textField(input.memo, "memo", false, 500);
  if (has("units")) {
    if (!Array.isArray(input.units)) throw new HttpError(400, "units는 목록이어야 합니다.");
    const nums = input.units.map((x) => intField(x, "units", 1, 99));
    f.units = [...new Set(nums)].sort((a, c) => a - c);
  }
  if (has("locations")) {
    if (!Array.isArray(input.locations)) throw new HttpError(400, "locations는 목록이어야 합니다.");
    const picked = input.locations.map((x) => choiceField(x, "locations", LOCATIONS));
    f.locations = LOCATIONS.filter((x) => picked.includes(x));
  }
  if (has("locationNote")) f.location_note = textField(input.locationNote, "locationNote", false, 300);
  if (has("series")) f.series = textField(input.series, "series", false, 80);
  if (has("term")) {
    const term = input.term === null ? 0 : intField(input.term, "term", 0, 2);
    f.term = term === 0 ? null : (term as 1 | 2);
  }
  if (allowPrice && has("price"))
    f.price = input.price === null ? 0 : intField(input.price, "price", 0, 10_000_000);
  if ((f.year === null) !== (f.month === null) && has("year") && has("month"))
    throw new HttpError(400, "시행 연도와 월은 함께 입력하세요.");
  return f;
}

export async function listBooks(actor: AppUser, query: { kind?: unknown; q?: unknown }) {
  let request = getSupabase().from("books").select("*").eq("is_active", true).order("name").limit(2000);
  const kind = queryText(query.kind);
  if (kind) request = request.eq("kind", choiceField(kind, "kind", KINDS));
  const keyword = queryText(query.q);
  if (keyword) {
    if (keyword.length > 50) throw new HttpError(400, "검색어가 너무 깁니다.");
    request = request.ilike("name", `%${keyword.replace(/[\\%_]/g, "\\$&")}%`);
  }
  const { data, error } = await request;
  if (error) throwDatabaseError(error);
  const withPrice = canSeePayment(actor);
  return (data ?? []).map((row) => bookResponse(row, withPrice));
}

export async function getBook(actor: AppUser, rawId: string) {
  const { data, error } = await getSupabase()
    .from("books")
    .select("*")
    .eq("id", numericId(rawId))
    .eq("is_active", true)
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "교재를 찾을 수 없습니다.");
  return bookResponse(data, canSeePayment(actor));
}

async function findByName(name: string) {
  const { data, error } = await getSupabase().from("books").select("*").eq("name", name).maybeSingle();
  if (error) throwDatabaseError(error);
  return data;
}

// 같은 이름의 교재는 하나만 둡니다. 삭제(보관)된 교재 이름을 다시 등록하면 그 교재를 되살립니다.
export async function createBook(value: unknown) {
  const input = objectBody(value);
  const fields = bookFields(input, false, true) as BookInsert;
  const full = {
    source: "", publisher: "", level: "", grade: null, range_text: "", year: null, month: null,
    ...fields,
  };
  const name =
    fields.name ?? (fields.kind === "사이트교재" ? siteBookName(full) : "");
  if (!name) throw new HttpError(400, "교재 이름을 입력하세요.");
  if (fields.kind === "사이트교재" && !fields.name && (!full.publisher || !full.source || (!full.range_text && !full.year && !fields.type)))
    throw new HttpError(400, "출판사, 사이트, 종류를 모두 입력하세요.");
  const existing = await findByName(name);
  if (existing?.is_active) throw new HttpError(409, "같은 이름의 교재가 이미 있습니다.");
  const db = getSupabase();
  const payload = { ...fields, name, is_active: true };
  const { data, error } = existing
    ? await db.from("books").update(payload).eq("id", existing.id).select("*").single()
    : await db.from("books").insert(payload).select("*").single();
  if (error) throwDatabaseError(error);
  return bookResponse(data!);
}

export async function updateBook(rawId: string, value: unknown) {
  const id = numericId(rawId);
  const input = objectBody(value);
  const fields = bookFields(input, true, true);
  if (!Object.keys(fields).length) throw new HttpError(400, "수정할 값을 입력하세요.");
  const db = getSupabase();
  const found = await db.from("books").select("*").eq("id", id).eq("is_active", true).maybeSingle();
  if (found.error) throwDatabaseError(found.error);
  if (!found.data) throw new HttpError(404, "교재를 찾을 수 없습니다.");
  const merged = { ...found.data, ...fields };
  // 사이트교재의 구성 요소를 바꾸면(이름은 직접 안 보냈다면) 이름도 다시 만듭니다.
  // 출판사나 사이트가 없는 교재(백발백중 등)는 이름을 직접 지은 것이라 그대로 둡니다.
  const partsChanged = ["source", "level", "grade", "publisher", "year", "month", "range_text", "type"].some(
    (key) => key in fields,
  );
  if (merged.kind === "사이트교재" && partsChanged && fields.name === undefined && merged.publisher && merged.source) {
    fields.name = siteBookName(merged);
  }
  if (fields.name && fields.name !== found.data.name) {
    const same = await findByName(fields.name);
    if (same && same.id !== id) {
      if (same.is_active) throw new HttpError(409, "같은 이름의 교재가 이미 있습니다.");
      // 보관된 같은 이름 교재가 이름을 막고 있으면 그 이름을 비켜 줍니다.
      const free = await db.from("books").update({ name: `${same.name} (삭제됨 ${same.id})` }).eq("id", same.id);
      if (free.error) throwDatabaseError(free.error);
    }
  }
  const { data, error } = await db.from("books").update(fields).eq("id", id).select("*").single();
  if (error) throwDatabaseError(error);
  return bookResponse(data!);
}

// 삭제는 "보관"입니다. 목록에서는 사라지지만 내신 명단·배부 기록에 적힌 이름은 그대로 남습니다.
export async function deleteBook(rawId: string) {
  const { data, error } = await getSupabase()
    .from("books")
    .update({ is_active: false })
    .eq("id", numericId(rawId))
    .eq("is_active", true)
    .select("id")
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "교재를 찾을 수 없습니다.");
}
