import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { AppUser } from "../types/auth.types";
import type {
  BillingSettingsRow,
  InvoiceInsert,
  InvoiceItemRow,
  InvoiceRow,
  StudentRow,
  TuitionGroup,
} from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  booleanField,
  choiceField,
  dateField,
  intField,
  numericId,
  objectBody,
  queryText,
  stringList,
  textField,
} from "../utils/input";

export const TUITION_GROUPS: readonly TuitionGroup[] = ["초등", "중1·중2", "중3", "고등"];
export const DEFAULT_TUITION: Record<TuitionGroup, number> = { 초등: 250000, "중1·중2": 300000, 중3: 330000, 고등: 380000 };
export const DEFAULT_TEMPLATES = {
  edu: "안녕하세요. 싹영어학원입니다.\n@익월@ 교육비 청구서 보내드립니다.",
  book: "안녕하세요. 싹영어학원입니다.\n@익월@ 교재비 청구서 보내드립니다.",
};
const GRADES = ["초1", "초2", "초3", "초4", "초5", "초6", "중1", "중2", "중3", "고1", "고2", "고3"];
const MAX_AMOUNT = 100_000_000;
const MAX_MONTHS = 12;

function must<T>(res: { data: T; error: unknown }): T {
  if (res.error) throwDatabaseError(res.error as never);
  return res.data;
}
const seoulToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

export function monthField(value: unknown, field = "month"): string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value))
    throw new HttpError(400, `'${field}'은(는) 2026-12 형식의 달이어야 합니다.`);
  return value;
}
const monthIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1;
const monthFromIndex = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
function monthRange(from: string, to: string): string[] {
  const a = monthIndex(from), b = monthIndex(to);
  if (b < a) throw new HttpError(400, "'from'이 'to'보다 늦을 수 없습니다.");
  if (b - a + 1 > MAX_MONTHS) throw new HttpError(400, `한 번에 ${MAX_MONTHS}개월까지만 볼 수 있습니다.`);
  return Array.from({ length: b - a + 1 }, (_, k) => monthFromIndex(a + k));
}

export const tuitionGroupOf = (grade: string): TuitionGroup =>
  grade.startsWith("고") ? "고등" : grade.startsWith("초") ? "초등" : grade === "중3" ? "중3" : "중1·중2";

// ── 설정 ──
type Settings = {
  tuition: Record<TuitionGroup, number>;
  discountRate: number;
  dueDays: number;
  payMethods: string[];
  billingStart: string;
  templates: { edu: string; book: string };
};
async function loadSettings(): Promise<Settings> {
  const db = getSupabase();
  const rates = must(await db.from("tuition_rates").select("*")) ?? [];
  const row = must(await db.from("billing_settings").select("*").eq("id", 1).maybeSingle()) as BillingSettingsRow | null;
  const tpls = must(await db.from("message_templates").select("*")) ?? [];
  const tuition = { ...DEFAULT_TUITION };
  for (const r of rates) tuition[r.grade_group] = r.amount;
  return {
    tuition,
    discountRate: row?.discount_rate ?? 5,
    dueDays: row?.due_days ?? 7,
    payMethods: row?.pay_methods ?? ["결제선생", "계좌이체", "지역화폐"],
    billingStart: row?.billing_start ?? seoulToday().slice(0, 7),
    templates: {
      edu: tpls.find((t) => t.kind === "edu")?.body ?? DEFAULT_TEMPLATES.edu,
      book: tpls.find((t) => t.kind === "book")?.body ?? DEFAULT_TEMPLATES.book,
    },
  };
}
const settingsResponse = (s: Settings) => ({ ...s, defaults: { tuition: DEFAULT_TUITION, templates: DEFAULT_TEMPLATES } });

export async function getSettings(_actor: AppUser) {
  return settingsResponse(await loadSettings());
}

export async function updateSettings(_actor: AppUser, value: unknown) {
  const input = objectBody(value);
  const db = getSupabase();
  if (input.tuition !== undefined) {
    const t = objectBody(input.tuition);
    const rows = Object.entries(t).map(([group, amount]) => ({
      grade_group: choiceField(group, "tuition", TUITION_GROUPS),
      amount: intField(amount, `tuition.${group}`, 0, MAX_AMOUNT),
    }));
    if (rows.length) {
      const res = await db.from("tuition_rates").upsert(rows, { onConflict: "grade_group" });
      if (res.error) throwDatabaseError(res.error);
    }
  }
  const patch: Partial<BillingSettingsRow> = {};
  if (input.discountRate !== undefined) patch.discount_rate = intField(input.discountRate, "discountRate", 0, 100);
  if (input.dueDays !== undefined) {
    if (typeof input.dueDays !== "number" || ![5, 7, 10, 14].includes(input.dueDays))
      throw new HttpError(400, "'dueDays'는 5, 7, 10, 14 중 하나여야 합니다.");
    patch.due_days = input.dueDays;
  }
  if (input.payMethods !== undefined) {
    const list = stringList(input.payMethods, "payMethods", 12, 20);
    if (new Set(list).size !== list.length) throw new HttpError(400, "결제 방법 이름이 겹칩니다.");
    patch.pay_methods = list;
  }
  if (input.billingStart !== undefined) patch.billing_start = monthField(input.billingStart, "billingStart");
  if (Object.keys(patch).length) {
    const res = await db.from("billing_settings").upsert({ id: 1, ...patch }, { onConflict: "id" });
    if (res.error) throwDatabaseError(res.error);
  }
  return settingsResponse(await loadSettings());
}

export async function saveTemplate(_actor: AppUser, rawKind: string, value: unknown) {
  const kind = choiceField(rawKind, "kind", ["edu", "book"] as const);
  const body = textField(objectBody(value).body, "body", true, 2000);
  const res = await getSupabase().from("message_templates").upsert({ kind, body }, { onConflict: "kind" });
  if (res.error) throwDatabaseError(res.error);
  return { kind, body };
}
export async function resetTemplate(_actor: AppUser, rawKind: string) {
  const kind = choiceField(rawKind, "kind", ["edu", "book"] as const);
  const res = await getSupabase().from("message_templates").delete().eq("kind", kind);
  if (res.error) throwDatabaseError(res.error);
  return { kind, body: DEFAULT_TEMPLATES[kind] };
}

// ── 청구서 계산 ──
function defaultEdu(s: Pick<StudentRow, "grade" | "partner">, st: Settings) {
  const base = st.tuition[tuitionGroupOf(s.grade)];
  const discount = s.partner === "형제자매" || s.partner === "싹수학" ? st.discountRate : 0;
  return { base, discount, amount: Math.round((base * (100 - discount)) / 100) };
}

type Bill = ReturnType<typeof buildBill>;
function buildBill(
  s: StudentRow,
  month: string,
  rows: InvoiceRow[],
  items: InvoiceItemRow[],
  st: Settings,
) {
  const def = defaultEdu(s, st);
  const e = rows.find((r) => r.kind === "edu");
  const paid = e?.status === "paid";
  const live = !e || (!e.custom && !paid); // 아직 안 낸 기본 금액은 지금 설정으로 다시 계산합니다.
  const edu = {
    id: e?.id ?? null,
    amount: live ? def.amount : e!.amount,
    base: def.amount,
    discount: live ? def.discount : e!.discount,
    custom: !!e?.custom,
    note: e?.note ?? "",
    paid,
    paidOn: e?.paid_on ?? null,
    via: e?.via ?? "",
    sent: !!e?.sent_at,
  };
  const b = rows.find((r) => r.kind === "book");
  const bookItems = b
    ? items.filter((i) => i.invoice_id === b.id).sort((x, y) => x.id - y.id).map((i) => ({ id: i.id, label: i.label, amount: i.amount, bookId: i.book_id }))
    : [];
  const book = {
    id: b?.id ?? null,
    items: bookItems,
    total: bookItems.reduce((a, i) => a + i.amount, 0),
    paid: !!b && bookItems.length > 0 && b.status === "paid",
    paidOn: b?.paid_on ?? null,
    via: b?.via ?? "",
    sent: !!b?.sent_at,
  };
  const extras = rows
    .filter((r) => r.kind === "extra")
    .sort((x, y) => x.id - y.id)
    .map((r) => ({ id: r.id, label: r.label, amount: r.amount, paid: r.status === "paid", paidOn: r.paid_on }));
  return {
    student: {
      id: s.id, name: s.name, school: s.school, grade: s.grade, level: s.level, partner: s.partner, isActive: s.is_active,
      payMethod: s.pay_method, payTel: s.pay_tel, parentPhone: s.parent_phone,
    },
    month,
    edu,
    book,
    extras,
  };
}

const startMonth = (s: StudentRow) => (s.joined_on ?? s.created_at).slice(0, 7);
function eligible(s: StudentRow, month: string, st: Settings, hasRows: boolean) {
  if (hasRows) return true;
  if (month < st.billingStart || month < startMonth(s)) return false;
  if (s.is_active) return true;
  return !!s.left_on && month <= s.left_on.slice(0, 7);
}
const byGradeName = (a: Bill, b: Bill) =>
  GRADES.indexOf(a.student.grade) - GRADES.indexOf(b.student.grade) || a.student.name.localeCompare(b.student.name, "ko");

async function loadBills(months: string[], studentId?: number): Promise<Bill[]> {
  const db = getSupabase();
  const st = await loadSettings();
  let sq = db.from("students").select("*");
  if (studentId) sq = sq.eq("id", studentId);
  const students = must(await sq) ?? [];
  let iq = db.from("invoices").select("*").in("month", months);
  if (studentId) iq = iq.eq("student_id", studentId);
  const invoices = must(await iq) ?? [];
  const bookIds = invoices.filter((r) => r.kind === "book").map((r) => r.id);
  const items = bookIds.length ? must(await db.from("invoice_items").select("*").in("invoice_id", bookIds)) ?? [] : [];
  const out: Bill[] = [];
  for (const month of months)
    for (const s of students) {
      const rows = invoices.filter((r) => r.student_id === s.id && r.month === month);
      if (eligible(s, month, st, rows.length > 0)) out.push(buildBill(s, month, rows, items, st));
    }
  return out.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0) || byGradeName(a, b));
}

export async function listInvoices(_actor: AppUser, query: { month?: unknown }) {
  const month = monthField(queryText(query.month));
  const rows = await loadBills([month]);
  return { month, rows };
}

export function linesOf(bills: Bill[]) {
  const out: {
    studentId: number; name: string; grade: string; level: string; payMethod: string; payTel: string; parentPhone: string;
    month: string; kind: "edu" | "book" | "extra"; label: string; id: number | null; amount: number; paid: boolean;
    paidOn: string | null; via: string; discount: number; custom: boolean; items: { label: string; amount: number }[];
  }[] = [];
  for (const b of bills) {
    const who = {
      studentId: b.student.id, name: b.student.name, grade: b.student.grade, level: b.student.level, payMethod: b.student.payMethod,
      payTel: b.student.payTel, parentPhone: b.student.parentPhone, month: b.month,
    };
    if (b.edu.amount > 0)
      out.push({ ...who, kind: "edu" as const, label: "", id: b.edu.id, amount: b.edu.amount, paid: b.edu.paid, paidOn: b.edu.paidOn,
        via: b.edu.via, discount: b.edu.discount, custom: b.edu.custom, items: [] });
    if (b.book.items.length)
      out.push({ ...who, kind: "book" as const, label: "", id: b.book.id, amount: b.book.total, paid: b.book.paid, paidOn: b.book.paidOn,
        via: b.book.via, discount: 0, custom: false, items: b.book.items.map((i) => ({ label: i.label, amount: i.amount })) });
    for (const x of b.extras)
      out.push({ ...who, kind: "extra" as const, label: x.label, id: x.id, amount: x.amount, paid: x.paid, paidOn: x.paid ? x.paidOn : null,
        via: "", discount: 0, custom: false, items: [] });
  }
  return out;
}

// 여러 달의 청구 줄(미납·결제 내역·대시보드·학생 팝업이 함께 씁니다)
export async function listLines(_actor: AppUser, query: { from?: unknown; to?: unknown; studentId?: unknown }) {
  const from = monthField(queryText(query.from), "from");
  const to = monthField(queryText(query.to) ?? from, "to");
  const sid = queryText(query.studentId);
  const months = monthRange(from, to);
  return { lines: linesOf(await loadBills(months, sid ? numericId(sid) : undefined)) };
}

// ── 수정 ──
async function loadStudent(id: number): Promise<StudentRow> {
  const s = must(await getSupabase().from("students").select("*").eq("id", id).maybeSingle());
  if (!s) throw new HttpError(404, "학생을 찾을 수 없습니다.");
  return s;
}
async function findRows(studentId: number, month: string) {
  return must(await getSupabase().from("invoices").select("*").eq("student_id", studentId).eq("month", month)) ?? [];
}
// 교육비·교재비 줄 하나를 찾고, 없으면 만듭니다(처음 건드릴 때 생깁니다).
async function ensureRow(studentId: number, month: string, kind: "edu" | "book", init: Partial<Omit<InvoiceInsert, "student_id" | "month" | "kind">>): Promise<InvoiceRow> {
  const db = getSupabase();
  const find = async () => (await findRows(studentId, month)).find((r) => r.kind === kind);
  const found = await find();
  if (found) return found;
  const made = await db.from("invoices").insert({ student_id: studentId, month, kind, ...init }).select("*").single();
  if (made.error) {
    if (made.error.code === "23505") {
      const again = await find();
      if (again) return again;
    }
    throwDatabaseError(made.error);
  }
  return made.data as InvoiceRow;
}
type Patch = Partial<Omit<InvoiceInsert, "student_id" | "month" | "kind">>;
async function update(id: number, patch: Patch) {
  const res = await getSupabase().from("invoices").update(patch).eq("id", id);
  if (res.error) throwDatabaseError(res.error);
}
async function billOf(studentId: number, month: string) {
  const [bill] = await loadBills([month], studentId);
  if (!bill) throw new HttpError(404, "청구서를 찾을 수 없습니다.");
  return bill;
}
const amountField = (v: unknown, field: string, min: number) => intField(v, field, min, MAX_AMOUNT);
const paidOnOf = (v: unknown, field: string) => (v === undefined || v === null || v === "" ? seoulToday() : dateField(v, field));

// 표의 수납 체크 하나(교육비·교재비·기타 한 건) 또는 기타 전체
export async function setPaid(_actor: AppUser, rawStudent: string, rawMonth: string, value: unknown) {
  const studentId = numericId(rawStudent), month = monthField(rawMonth);
  const input = objectBody(value);
  const kind = choiceField(input.kind, "kind", ["edu", "book", "extra", "extras"] as const);
  const paid = booleanField(input.paid, "paid");
  const paidOn = paid ? paidOnOf(input.paidOn, "paidOn") : null;
  const state = { status: paid ? ("paid" as const) : ("unpaid" as const), paid_on: paidOn, via: "" };
  const s = await loadStudent(studentId);
  const st = await loadSettings();
  if (kind === "edu") {
    const def = defaultEdu(s, st);
    const row = await ensureRow(studentId, month, "edu", { amount: def.amount, discount: def.discount });
    // 기본 금액은 수납하는 순간의 값으로 굳힙니다.
    await update(row.id, { ...state, ...(row.custom ? {} : { amount: def.amount, discount: def.discount }) });
  } else if (kind === "book") {
    const row = (await findRows(studentId, month)).find((r) => r.kind === "book");
    if (!row) throw new HttpError(400, "이 달에 교재비가 없습니다.");
    await update(row.id, state);
  } else if (kind === "extra") {
    const id = typeof input.id === "number" && Number.isSafeInteger(input.id) && input.id > 0 ? input.id : null;
    const row = (await findRows(studentId, month)).find((r) => r.kind === "extra" && r.id === id);
    if (!row) throw new HttpError(404, "기타 청구를 찾을 수 없습니다.");
    await update(row.id, state);
  } else {
    const rows = (await findRows(studentId, month)).filter((r) => r.kind === "extra");
    if (!rows.length) throw new HttpError(400, "이 달에 기타 청구가 없습니다.");
    for (const r of rows) await update(r.id, { ...state, paid_on: paid ? (r.paid_on ?? paidOn) : null });
  }
  return billOf(studentId, month);
}

// 결제선생 문구를 보냈는지 체크
export async function setSent(_actor: AppUser, rawStudent: string, rawMonth: string, value: unknown) {
  const studentId = numericId(rawStudent), month = monthField(rawMonth);
  const input = objectBody(value);
  const kind = choiceField(input.kind, "kind", ["edu", "book"] as const);
  const sent = booleanField(input.sent, "sent");
  const s = await loadStudent(studentId);
  const patch = { sent_at: sent ? new Date().toISOString() : null };
  if (kind === "edu") {
    const def = defaultEdu(s, await loadSettings());
    const row = await ensureRow(studentId, month, "edu", { amount: def.amount, discount: def.discount });
    await update(row.id, patch);
  } else {
    const row = (await findRows(studentId, month)).find((r) => r.kind === "book");
    if (!row) throw new HttpError(400, "이 달에 교재비가 없습니다.");
    await update(row.id, patch);
  }
  return billOf(studentId, month);
}

// 청구서 수정·등록 팝업: 교육비 금액·메모·수납과 기타 청구를 한 번에 저장합니다.
export async function saveInvoice(_actor: AppUser, rawStudent: string, rawMonth: string, value: unknown) {
  const studentId = numericId(rawStudent), month = monthField(rawMonth);
  const input = objectBody(value);
  const s = await loadStudent(studentId);
  const st = await loadSettings();
  const def = defaultEdu(s, st);
  const db = getSupabase();

  // 먼저 입력을 모두 검사해서, 잘못된 값이 있으면 아무것도 바꾸지 않습니다.
  const extrasIn = input.extras === undefined ? null : input.extras;
  if (extrasIn !== null && (!Array.isArray(extrasIn) || extrasIn.length > 30)) throw new HttpError(400, "'extras'는 최대 30개의 목록이어야 합니다.");
  const existing = await findRows(studentId, month);
  const extras = (extrasIn ?? []).map((raw: unknown, i: number) => {
    const x = objectBody(raw);
    const id = x.id === undefined || x.id === null ? null : numericId(String(x.id));
    if (id !== null && !existing.some((r) => r.kind === "extra" && r.id === id)) throw new HttpError(404, `기타 청구 ${i + 1}을(를) 찾을 수 없습니다.`);
    const label = textField(x.label, `extras[${i}].label`, true, 60);
    const amount = amountField(x.amount, `extras[${i}].amount`, 1);
    const paid = booleanField(x.paid ?? false, `extras[${i}].paid`);
    return { id, label, amount, paid, paidOn: paid ? paidOnOf(x.paidOn, `extras[${i}].paidOn`) : null };
  });
  const eduAmount = input.eduAmount === undefined ? undefined : input.eduAmount === null ? null : amountField(input.eduAmount, "eduAmount", 0);
  const eduNote = input.eduNote === undefined ? undefined : textField(input.eduNote, "eduNote", false, 60);
  const eduPaid = input.eduPaid === undefined ? undefined : booleanField(input.eduPaid, "eduPaid");
  const eduPaidOn = eduPaid ? paidOnOf(input.eduPaidOn, "eduPaidOn") : null;

  if (eduAmount !== undefined || eduNote !== undefined || eduPaid !== undefined) {
    const row = await ensureRow(studentId, month, "edu", { amount: def.amount, discount: def.discount });
    const patch: Patch = {};
    if (eduAmount !== undefined) {
      if (eduAmount === null || eduAmount === def.amount) Object.assign(patch, { custom: false, amount: def.amount, discount: def.discount });
      else Object.assign(patch, { custom: true, amount: eduAmount, discount: 0 });
    }
    if (eduNote !== undefined) patch.note = eduNote;
    if (eduPaid !== undefined) {
      const changed = eduPaid !== (row.status === "paid") || (eduPaid && eduPaidOn !== row.paid_on);
      Object.assign(patch, { status: eduPaid ? "paid" : "unpaid", paid_on: eduPaidOn, ...(changed ? { via: "" } : {}) });
    }
    await update(row.id, patch);
  }
  if (extrasIn !== null) {
    const keep = new Set(extras.map((x) => x.id).filter((x): x is number => x !== null));
    for (const r of existing.filter((r) => r.kind === "extra" && !keep.has(r.id))) {
      const del = await db.from("invoices").delete().eq("id", r.id);
      if (del.error) throwDatabaseError(del.error);
    }
    for (const x of extras) {
      const fields = { label: x.label, amount: x.amount, status: x.paid ? ("paid" as const) : ("unpaid" as const), paid_on: x.paidOn };
      if (x.id !== null) await update(x.id, fields);
      else {
        const made = await db.from("invoices").insert({ student_id: studentId, month, kind: "extra", ...fields });
        if (made.error) throwDatabaseError(made.error);
      }
    }
  }
  return billOf(studentId, month);
}

// 교재비 선택 팝업: 이 달의 교재 목록을 통째로 바꿉니다. 한 번 입력한 가격은 교재 이름으로 기억합니다.
export async function setBook(_actor: AppUser, rawStudent: string, rawMonth: string, value: unknown) {
  const studentId = numericId(rawStudent), month = monthField(rawMonth);
  const input = objectBody(value);
  if (!Array.isArray(input.items) || input.items.length > 30) throw new HttpError(400, "'items'는 최대 30개의 교재 목록이어야 합니다.");
  const seen = new Set<string>();
  const items = input.items.map((raw: unknown, i: number) => {
    const x = objectBody(raw);
    const label = textField(x.label, `items[${i}].label`, true, 120);
    if (seen.has(label)) throw new HttpError(400, `교재 '${label}'이(가) 두 번 들어 있어요.`);
    seen.add(label);
    const bookId = x.bookId === undefined || x.bookId === null ? null : numericId(String(x.bookId));
    return { label, amount: amountField(x.amount, `items[${i}].amount`, 1), book_id: bookId };
  });
  await loadStudent(studentId);
  const db = getSupabase();
  const found = (await findRows(studentId, month)).find((r) => r.kind === "book");
  if (!items.length) {
    if (found) {
      const del = await db.from("invoices").delete().eq("id", found.id);
      if (del.error) throwDatabaseError(del.error);
    }
    return billOf(studentId, month);
  }
  const ids = items.map((i) => i.book_id).filter((x): x is number => x !== null);
  if (ids.length) {
    const known = must(await db.from("books").select("id").in("id", ids)) ?? [];
    if (known.length !== new Set(ids).size) throw new HttpError(400, "없는 교재가 들어 있어요.");
  }
  const total = items.reduce((a, i) => a + i.amount, 0);
  const row = await ensureRow(studentId, month, "book", { amount: total });
  await update(row.id, { amount: total });
  const clear = await db.from("invoice_items").delete().eq("invoice_id", row.id);
  if (clear.error) throwDatabaseError(clear.error);
  const made = await db.from("invoice_items").insert(items.map((i) => ({ invoice_id: row.id, ...i })));
  if (made.error) throwDatabaseError(made.error);
  const mem = await db.from("book_prices").upsert(items.map((i) => ({ name: i.label, price: i.amount })), { onConflict: "name" });
  if (mem.error) throwDatabaseError(mem.error);
  return billOf(studentId, month);
}

// 교재비 팝업에 띄울 교재: 이 학생에게 배부하기로 한 교재(배부 여부 포함)와 가격(교재 목록 가격 → 기억해 둔 가격 순)
export async function bookCandidates(_actor: AppUser, rawStudent: string) {
  const studentId = numericId(rawStudent);
  await loadStudent(studentId);
  const db = getSupabase();
  const hand = must(await db.from("handouts").select("book_id,done,context,term_key").eq("student_id", studentId)) ?? [];
  const books = must(await db.from("books").select("id,name,kind,price,is_active").order("name")) ?? [];
  const remembered = new Map((must(await db.from("book_prices").select("*")) ?? []).map((p) => [p.name, p.price]));
  const priceOf = (b: { name: string; kind: string; price: number }) => (b.kind === "정규발행교재" && b.price > 0 ? b.price : remembered.get(b.name) ?? null);
  const byId = new Map(books.map((b) => [b.id, b]));
  const cand = new Map<string, { label: string; bookId: number; done: boolean; price: number | null }>();
  for (const h of hand) {
    const b = byId.get(h.book_id);
    if (!b) continue;
    const cur = cand.get(b.name);
    cand.set(b.name, { label: b.name, bookId: b.id, done: !!cur?.done || h.done, price: priceOf(b) });
  }
  const suggest = books.filter((b) => b.is_active).slice(0, 500).map((b) => ({ label: b.name, bookId: b.id, price: priceOf(b) }));
  return { candidates: [...cand.values()], suggest, remembered: Object.fromEntries(remembered) };
}
