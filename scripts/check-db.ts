import "dotenv/config";
import { getSupabase, throwDatabaseError } from "../src/config/supabase";

async function main() {
  for (const table of [
    "profiles", "teachers", "students", "classes", "enrollments", "class_teachers",
    "books", "class_books", "handouts", "exam_schedules", "tuition_rates",
    "invoices", "invoice_items", "message_templates",
  ] as const) {
    const { error } = await getSupabase().from(table).select("*").limit(1);
    if (error) throwDatabaseError(error);
    console.log(`[Supabase] ${table} 연결 확인 성공`);
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
