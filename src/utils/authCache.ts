import { createHash } from "node:crypto";
import type { AppUser } from "../types/auth.types";

// [이론: 지연 시간] 서버와 DB가 멀리 떨어져 있으면 요청마다 DB 왕복(토큰 검증 + 프로필 조회)이 가장 큰 비용입니다.
// 같은 토큰의 검증 결과를 짧게 기억해 그 두 번의 왕복을 건너뜁니다. 토큰 원문은 저장하지 않고 해시만 키로 씁니다.
// 기본값은 운영(production)에서만 30초이고, AUTH_CACHE_SECONDS=0이면 끕니다(테스트·개발 기본값).
const MAX_ENTRIES = 500;
const cache = new Map<string, { auth: AppUser; until: number }>();

function ttlMs(): number {
  const raw = process.env.AUTH_CACHE_SECONDS;
  const seconds = raw === undefined || raw.trim() === "" ? (process.env.NODE_ENV === "production" ? 30 : 0) : Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 300) * 1000 : 0;
}
const keyOf = (token: string) => createHash("sha256").update(token).digest("hex");

export function getCachedAuth(token: string): AppUser | undefined {
  if (!ttlMs()) return undefined;
  const key = keyOf(token);
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.until <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return hit.auth;
}

export function setCachedAuth(token: string, auth: AppUser): void {
  const ttl = ttlMs();
  if (!ttl) return;
  if (cache.size >= MAX_ENTRIES) {
    const now = Date.now();
    for (const [k, v] of cache) if (v.until <= now) cache.delete(k);
    // 아직 남는다면 가장 오래된 항목부터 버립니다.
    while (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  }
  cache.set(keyOf(token), { auth, until: Date.now() + ttl });
}

// 이 앱에서 프로필(이름·역할·활성 여부)을 바꾸면 그 사용자의 기억을 바로 지웁니다. id가 없으면 전부 지웁니다.
export function forgetAuth(userId?: string): void {
  if (!userId) {
    cache.clear();
    return;
  }
  for (const [k, v] of cache) if (v.auth.id === userId) cache.delete(k);
}
