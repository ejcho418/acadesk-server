export type Role = "owner" | "manager" | "teacher";
// owner = 원장, manager = 실장, teacher = 선생
export const ROLES: readonly Role[] = ["owner", "manager", "teacher"];

export type ProfileRow = {
  id: string;
  email: string;
  name: string;
  roles: Role[];
  phone: string;
  notify: Record<string, boolean>;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};
export type Partner = "" | "싹수학" | "형제자매";
export type PayMethod = "결제선생" | "현장결제" | "계좌이체";
export type Level = "" | "hi" | "mid" | "low";
export type StudentRow = {
  id: number;
  name: string;
  school: string;
  grade: string;
  birth_year: number | null;
  student_phone: string;
  parent_phone: string;
  attend_days: string;
  partner: Partner;
  family: string[];
  pay_method: PayMethod;
  pay_tel: string;
  level: Level;
  is_active: boolean;
  left_on: string | null;
  joined_on: string | null;
  created_at: string;
  updated_at: string;
};
export type StudentInsert = Pick<StudentRow, "name" | "school" | "grade"> &
  Partial<Omit<StudentRow, "id" | "name" | "school" | "grade">>;
export type ClassRow = {
  id: number;
  name: string;
  days: string;
  start_time: string;
  room: string;
  position: number;
  created_at: string;
  updated_at: string;
};
export type ClassInsert = Pick<ClassRow, "name"> &
  Partial<Omit<ClassRow, "id" | "name">>;
export type EnrollmentRow = {
  student_id: number;
  class_id: number;
  cell_id: number | null;
  tag: string; // '' | 시작 시각(4:30) | 요일 한정(수만) | ta
  created_at: string;
};
export type EnrollmentInsert = Pick<EnrollmentRow, "student_id" | "class_id"> &
  Partial<Pick<EnrollmentRow, "cell_id" | "tag" | "created_at">>;
export type TtRowRow = { id: number; days: string; position: number; label: string; created_at: string };
export type TtRowInsert = Pick<TtRowRow, "days"> & Partial<Omit<TtRowRow, "id" | "days">>;
export type TtCellRow = { id: number; row_id: number; class_id: number; span: number; same: boolean };
export type TtCellInsert = Pick<TtCellRow, "row_id" | "class_id"> & Partial<Omit<TtCellRow, "id" | "row_id" | "class_id">>;
export type ProgressRow = {
  class_id: number;
  lesson_on: string;
  student_id: number;
  att: "" | "지각" | "결석";
  book: string;
  range_text: string;
  hw: string;
  memo: string;
  saved_by: string | null;
  saved_at: string;
};
export type TimetableBaselineRow = { id: number; data: unknown; taken_at: string };
export type Title = "원장님" | "실장님" | "선생님";
export type TeacherRow = {
  id: number;
  name: string;
  title: Title;
  profile_id: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};
export type TeacherInsert = Pick<TeacherRow, "name"> &
  Partial<Omit<TeacherRow, "id" | "name">>;
export type ClassTeacherRow = { class_id: number; teacher_id: number };
export type BookRow = {
  id: number;
  name: string;
  kind: "정규발행교재" | "사이트교재";
  source: string;
  publisher: string;
  type: string;
  level: string;
  grade: number | null;
  range_text: string;
  year: number | null;
  month: number | null;
  paper_count: number;
  has_pdf: boolean;
  memo: string;
  price: number;
  units: number[];
  locations: string[];
  location_note: string;
  series: string;
  term: 1 | 2 | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};
export type BookInsert = Pick<BookRow, "name"> &
  Partial<Omit<BookRow, "id" | "name">>;
export type ClassBookRow = { class_id: number; book_id: number; position: number };
export type HandoutRow = {
  student_id: number;
  book_id: number;
  context: "regular" | "exam";
  term_key: string;
  category: string;
  range_kind: "교과서" | "모의고사" | "부교재";
  done: boolean;
  done_at: string | null;
};
export type ExamScheduleRow = {
  id: number;
  school: string;
  grade: string;
  academic_year: number;
  semester: 1 | 2;
  exam_kind: "중간" | "기말";
  start_date: string;
  end_date: string;
  english_date: string | null;
  range_text: string;
  range_mock: string;
  range_sub: string;
  created_at: string;
  updated_at: string;
};
export type ExamScheduleInsert = Pick<
  ExamScheduleRow,
  "school" | "grade" | "academic_year" | "semester" | "exam_kind" | "start_date" | "end_date"
> &
  Partial<Omit<ExamScheduleRow, "id">>;
export type SnapshotRow = {
  month: string;
  taken_at: string;
  taken_by: string | null;
  source: "manual" | "auto";
  student_count: number;
  students: unknown[];
};
export type TuitionGroup = "초등" | "중1·중2" | "중3" | "고등";
export type TuitionRateRow = {
  grade_group: TuitionGroup;
  amount: number;
  updated_at: string;
};
export type InvoiceKind = "edu" | "book" | "extra";
export type InvoiceRow = {
  id: number;
  student_id: number;
  month: string;
  kind: InvoiceKind;
  label: string;
  amount: number;
  custom: boolean;
  discount: number;
  status: "unpaid" | "paid";
  paid_on: string | null;
  via: string;
  sent_at: string | null;
  note: string;
  created_at: string;
  updated_at: string;
};
export type InvoiceInsert = Pick<InvoiceRow, "student_id" | "month" | "kind"> &
  Partial<Omit<InvoiceRow, "id" | "student_id" | "month" | "kind">>;
export type InvoiceItemRow = {
  id: number;
  invoice_id: number;
  book_id: number | null;
  label: string;
  amount: number;
};
export type InvoiceItemInsert = Pick<InvoiceItemRow, "invoice_id" | "label" | "amount"> &
  Partial<Pick<InvoiceItemRow, "book_id">>;
export type MessageTemplateRow = {
  kind: "edu" | "book";
  body: string;
  updated_at: string;
};
export type AcademyRow = {
  id: number; name: string; tel: string; biz: string; addr: string; logo: string;
  academic_year: number; term_month: number;
  rooms: string[]; day_sets: string[]; slots: string[];
  book_sites: string[]; book_publishers: string[]; book_types: string[];
  updated_at: string;
};
export type BookPriceRow = { name: string; price: number; updated_at: string };
export type BillingSettingsRow = {
  id: number;
  discount_rate: number;
  due_days: number;
  pay_methods: string[];
  billing_start: string;
  updated_at: string;
};

type Table<Row, Insert, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};
export interface Database {
  public: {
    Tables: {
      profiles: Table<ProfileRow, ProfileRow>;
      teachers: Table<TeacherRow, TeacherInsert>;
      students: Table<StudentRow, StudentInsert>;
      classes: Table<ClassRow, ClassInsert>;
      enrollments: Table<EnrollmentRow, EnrollmentInsert>;
      class_teachers: Table<ClassTeacherRow, ClassTeacherRow>;
      tt_rows: Table<TtRowRow, TtRowInsert>;
      tt_cells: Table<TtCellRow, TtCellInsert>;
      progress_records: Table<ProgressRow, Pick<ProgressRow, "class_id" | "lesson_on" | "student_id"> & Partial<ProgressRow>>;
      timetable_baseline: Table<TimetableBaselineRow, Pick<TimetableBaselineRow, "data"> & Partial<TimetableBaselineRow>>;
      books: Table<BookRow, BookInsert>;
      class_books: Table<ClassBookRow, Pick<ClassBookRow, "class_id" | "book_id"> & Partial<ClassBookRow>>;
      handouts: Table<HandoutRow, Pick<HandoutRow, "student_id" | "book_id"> & Partial<HandoutRow>>;
      exam_schedules: Table<ExamScheduleRow, ExamScheduleInsert>;
      tuition_rates: Table<TuitionRateRow, Pick<TuitionRateRow, "grade_group" | "amount">>;
      invoices: Table<InvoiceRow, InvoiceInsert>;
      invoice_items: Table<InvoiceItemRow, InvoiceItemInsert>;
      message_templates: Table<MessageTemplateRow, Pick<MessageTemplateRow, "kind" | "body">>;
      book_prices: Table<BookPriceRow, Pick<BookPriceRow, "name" | "price"> & Partial<BookPriceRow>>;
      billing_settings: Table<BillingSettingsRow, Partial<BillingSettingsRow>>;
      academy_settings: Table<AcademyRow, Partial<AcademyRow>>;
      student_snapshots: Table<SnapshotRow, SnapshotRow>;
    };
    Views: Record<never, never>;
    Functions: {
      set_acadesk_user_roles: {
        Args: { p_user_id: string; p_roles: string[] };
        Returns: ProfileRow[];
      };
      take_acadesk_snapshot: {
        Args: { p_user_id: string; p_source: "manual" | "auto" };
        Returns: SnapshotRow[];
      };
      promote_acadesk_students: {
        Args: { p_year: number };
        Returns: { promoted: number; graduated: number }[];
      };
      list_acadesk_sessions: {
        Args: { p_user_id: string };
        Returns: { id: string; user_agent: string | null; ip: string | null; created_at: string; refreshed_at: string | null }[];
      };
      revoke_acadesk_session: {
        Args: { p_user_id: string; p_session_id: string };
        Returns: { id: string }[];
      };
      deactivate_acadesk_account: {
        Args: { p_user_id: string };
        Returns: undefined;
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
}
