jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import { monthField, tuitionGroupOf, DEFAULT_TUITION, linesOf } from "../src/services/payments.service";

test.each([
  ["초1", "초등"], ["초6", "초등"], ["중1", "중1·중2"], ["중2", "중1·중2"], ["중3", "중3"],
  ["고1", "고등"], ["고3", "고등"],
])("%s의 교육비 묶음은 %s", (grade, group) => {
  expect(tuitionGroupOf(grade)).toBe(group);
  expect(DEFAULT_TUITION[group as keyof typeof DEFAULT_TUITION]).toBeGreaterThan(0);
});
test.each(["2026-1", "2026-13", "202612", "", null, 202612, "2026-00"])("달 형식 %p는 거절", (v) => {
  expect(() => monthField(v)).toThrow();
});
test("달 형식 통과", () => {
  expect(monthField("2026-12")).toBe("2026-12");
});
test("줄 목록은 교육비·교재비·기타를 나누고, 금액 0원 교육비와 빈 교재비는 만들지 않는다", () => {
  const student = { id: 1, name: "가", school: "s", grade: "중1", level: "hi" as const, partner: "" as const, isActive: true, payMethod: "결제선생" as const, payTel: "", parentPhone: "" };
  const bill = {
    student, month: "2026-12",
    edu: { id: null, amount: 0, base: 0, discount: 0, custom: true, note: "", paid: false, paidOn: null, via: "", sent: false },
    book: { id: 5, items: [{ id: 1, label: "교재", amount: 9000, bookId: null }], total: 9000, paid: true, paidOn: "2026-12-02", via: "", sent: false },
    extras: [{ id: 7, label: "특강비", amount: 30000, paid: false, paidOn: null }],
  };
  const lines = linesOf([bill]);
  expect(lines.map((l) => [l.kind, l.amount, l.paid])).toEqual([["book", 9000, true], ["extra", 30000, false]]);
});
