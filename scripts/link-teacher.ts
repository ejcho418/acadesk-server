import "dotenv/config";
import { getSupabase, throwDatabaseError } from "../src/config/supabase";

// 로그인 계정을 시간표의 선생님에 연결합니다. 연결된 계정만 "내 반"과 그 반의 학생을 볼 수 있습니다.
// 예: npm run link-teacher -- teacher@example.com 선생A
// 같은 이름의 선생님이 없으면 새로 만들고, 호칭은 계정의 역할(원장→원장님, 실장→실장님, 그 외 선생님)에 맞춥니다.
async function main() {
  const [email, name] = process.argv.slice(2);
  if (!email || !name?.trim())
    throw new Error("사용법: npm run link-teacher -- <이메일> <선생님 이름>");
  const db = getSupabase();
  const found = await db
    .from("profiles")
    .select("id,roles")
    .eq("email", email.trim().toLowerCase());
  if (found.error) throwDatabaseError(found.error);
  if (!found.data || found.data.length !== 1)
    throw new Error("해당 이메일의 프로필 한 개가 필요합니다. 먼저 계정을 만드세요.");
  const { id, roles } = found.data[0];
  const title = roles.includes("owner") ? "원장님" : roles.includes("manager") ? "실장님" : "선생님";
  const teacher = await db.from("teachers").select("id,profile_id").eq("name", name.trim()).maybeSingle();
  if (teacher.error) throwDatabaseError(teacher.error);
  if (teacher.data?.profile_id && teacher.data.profile_id !== id)
    throw new Error("그 선생님은 이미 다른 계정에 연결되어 있습니다.");
  const saved = teacher.data
    ? await db.from("teachers").update({ profile_id: id }).eq("id", teacher.data.id)
    : await db.from("teachers").insert({ name: name.trim(), title, profile_id: id });
  if (saved.error) throwDatabaseError(saved.error);
  console.log(`${email} 계정을 선생님 '${name.trim()}'에 연결했습니다.`);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
