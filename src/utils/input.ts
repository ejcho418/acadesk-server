import HttpError from "./httpError";

export function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "JSON 객체를 입력하세요.");
  return value as Record<string, unknown>;
}
export function textField(
  value: unknown,
  field: string,
  required = false,
  max = 2000,
): string {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `'${field}' is required`);
    return "";
  }
  if (
    typeof value !== "string" ||
    value.trim().length > max ||
    (required && !value.trim())
  ) {
    throw new HttpError(400, `'${field}' 값이 올바르지 않습니다.`);
  }
  return value.trim();
}
export function booleanField(value: unknown, field: string): boolean {
  if (typeof value !== "boolean")
    throw new HttpError(400, `'${field}'은(는) true 또는 false여야 합니다.`);
  return value;
}
export function phoneField(value: unknown, field: string): string {
  const text = textField(value, field, false, 20);
  if (!/^[0-9+ -]*$/.test(text))
    throw new HttpError(400, `'${field}'은(는) 숫자와 -만 입력할 수 있습니다.`);
  return text;
}
// 초1~초6, 중1~중3, 고1~고3
export function gradeField(value: unknown): string {
  if (typeof value !== "string" || !/^(초[1-6]|중[1-3]|고[1-3])$/.test(value))
    throw new HttpError(400, "'grade'는 초1~초6, 중1~중3, 고1~고3 중 하나여야 합니다.");
  return value;
}
export function birthYearField(value: unknown): number | null {
  if (value === null || value === "") return null;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1990 ||
    value > 2100
  )
    throw new HttpError(400, "'birthYear'는 1990~2100 사이의 정수여야 합니다.");
  return value;
}
export function emailField(value: unknown): string {
  const email = textField(value, "email", true, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new HttpError(400, "이메일 형식이 올바르지 않습니다.");
  return email;
}
export function numericId(value: string): number {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new HttpError(400, "ID는 양의 정수여야 합니다.");
  return Number(value);
}
export function uuid(value: string): string {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new HttpError(400, "사용자 ID가 올바르지 않습니다.");
  return value;
}
// 쿼리 문자열의 값을 문자열 하나로 읽습니다(배열·객체는 무시).
export function queryText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

// 보기 중 하나만 허용합니다.
export function choiceField<T extends string>(
  value: unknown,
  field: string,
  choices: readonly T[],
): T {
  if (typeof value !== "string" || !(choices as readonly string[]).includes(value))
    throw new HttpError(
      400,
      `'${field}'은(는) ${choices.map((c) => c || "(빈 값)").join(", ")} 중 하나여야 합니다.`,
    );
  return value as T;
}
const WEEK = ["월", "화", "수", "목", "금", "토", "일"];
// "월/수", "월수", "수, 월"처럼 받아도 요일 순서·중복 없는 "월/수"로 맞춥니다. 빈 값은 요일 미정입니다.
export function daysField(value: unknown, field = "days"): string {
  if (value === null || value === "") return "";
  if (typeof value !== "string" || /[^월화수목금토일/,\s]/.test(value))
    throw new HttpError(400, `'${field}'은(는) 월~일 요일을 "월/수"처럼 입력해야 합니다.`);
  return WEEK.filter((d) => value.includes(d)).join("/");
}
export function timeField(value: unknown, field = "startTime"): string {
  if (value === null || value === "") return "";
  if (typeof value !== "string" || !/^\d{1,2}:\d{2}$/.test(value.trim()))
    throw new HttpError(400, `'${field}'은(는) "5:00"처럼 시:분으로 입력해야 합니다.`);
  return value.trim();
}
export function stringList(
  value: unknown,
  field: string,
  maxItems = 10,
  maxLength = 40,
): string[] {
  if (!Array.isArray(value) || value.length > maxItems)
    throw new HttpError(400, `'${field}'은(는) 최대 ${maxItems}개의 문자열 목록이어야 합니다.`);
  return value.map((item) => {
    if (typeof item !== "string" || !item.trim() || item.trim().length > maxLength)
      throw new HttpError(400, `'${field}'의 항목이 올바르지 않습니다.`);
    return item.trim();
  });
}
export function idList(value: unknown, field: string, maxItems = 10): number[] {
  if (!Array.isArray(value) || value.length > maxItems)
    throw new HttpError(400, `'${field}'은(는) 최대 ${maxItems}개의 ID 목록이어야 합니다.`);
  const ids = value.map((id) => {
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)
      throw new HttpError(400, `'${field}'의 ID가 올바르지 않습니다.`);
    return id;
  });
  return [...new Set(ids)];
}
// "2026-12-07" 형식의 실제 있는 날짜만 받습니다(2026-02-30 같은 값은 거절).
export function dateField(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new HttpError(400, `'${field}'은(는) 2026-12-07 형식의 날짜여야 합니다.`);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    throw new HttpError(400, `'${field}' 날짜가 올바르지 않습니다.`);
  return value;
}
export function intField(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
    throw new HttpError(400, `'${field}'은(는) ${min}~${max} 사이의 정수여야 합니다.`);
  return value;
}
// 쿼리 문자열로 온 정수("2026")를 읽습니다. 값이 없으면 undefined입니다.
export function queryInt(value: unknown, field: string, min: number, max: number): number | undefined {
  const text = queryText(value);
  if (text === undefined) return undefined;
  if (!/^\d{1,4}$/.test(text)) throw new HttpError(400, `'${field}'이(가) 올바르지 않습니다.`);
  return intField(Number(text), field, min, max);
}
