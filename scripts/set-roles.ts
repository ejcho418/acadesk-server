import "dotenv/config";
import { getSupabase, throwDatabaseError } from "../src/config/supabase";

// 첫 원장 계정을 만들 때 사용합니다. 예: npm run set-roles -- me@example.com owner
// 여러 역할은 쉼표로 구분합니다. 예: npm run set-roles -- me@example.com owner,teacher
async function main() {
  const [email, rolesArg] = process.argv.slice(2);
  const roles = (rolesArg ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  if (!email || !roles.length)
    throw new Error(
      "사용법: npm run set-roles -- <이메일> <owner|manager|teacher[,...]>",
    );
  const db = getSupabase();
  const { data, error } = await db
    .from("profiles")
    .select("id")
    .eq("email", email.trim().toLowerCase());
  if (error) throwDatabaseError(error);
  if (!data || data.length !== 1)
    throw new Error(
      "해당 이메일의 프로필 한 개가 필요합니다. 먼저 Supabase Auth에서 계정을 만드세요.",
    );
  const result = await db.rpc("set_acadesk_user_roles", {
    p_user_id: data[0].id,
    p_roles: roles,
  });
  if (result.error) throwDatabaseError(result.error);
  console.log(`역할을 ${roles.join(", ")}(으)로 변경했습니다.`);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
