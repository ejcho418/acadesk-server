import type { PGlite } from "@electric-sql/pglite";

// supabase-js 쿼리 빌더를 흉내 내는 대역입니다. 같은 서비스 코드가 PGlite(진짜 Postgres)에 SQL을 보내도록 바꿔서,
// 스키마·제약·RPC·upsert까지 실제로 실행해 봅니다. 결과는 PostgREST처럼 to_jsonb 모양(날짜는 문자열, bigint는 숫자)으로 돌려줍니다.
type Filter = { col: string; op: string; val: unknown };
type Result = { data: unknown; error: { code?: string; message: string; status?: number } | null };
const VOID_FUNCTIONS = new Set(["deactivate_acadesk_account"]);
const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`식별자가 올바르지 않습니다: ${name}`);
  return `"${name}"`;
};
const fail = (e: unknown): Result => {
  const err = e as { code?: string; message?: string };
  return { data: null, error: { code: err.code, message: err.message ?? String(e) } };
};

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private cols = "*";
  private returning = false;
  private filters: Filter[] = [];
  private orders: { col: string; asc: boolean }[] = [];
  private max: number | null = null;
  private mode: "one" | "maybe" | null = null;
  private values: Record<string, unknown> | Record<string, unknown>[] | null = null;
  private opts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  constructor(private db: PGlite, private table: string) {}

  select(cols = "*") { if (this.op === "select") this.cols = cols; else { this.returning = true; this.cols = cols; } return this; }
  insert(values: Query["values"]) { this.op = "insert"; this.values = values; return this; }
  update(values: Query["values"]) { this.op = "update"; this.values = values; return this; }
  upsert(values: Query["values"], opts: Query["opts"] = {}) { this.op = "upsert"; this.values = values; this.opts = opts; return this; }
  delete() { this.op = "delete"; return this; }
  eq(col: string, val: unknown) { this.filters.push({ col, op: "=", val }); return this; }
  neq(col: string, val: unknown) { this.filters.push({ col, op: "<>", val }); return this; }
  in(col: string, val: unknown[]) { this.filters.push({ col, op: "in", val }); return this; }
  ilike(col: string, val: string) { this.filters.push({ col, op: "ilike", val }); return this; }
  match(obj: Record<string, unknown>) { Object.entries(obj).forEach(([k, v]) => this.eq(k, v)); return this; }
  order(col: string, o: { ascending?: boolean } = {}) { this.orders.push({ col, asc: o.ascending !== false }); return this; }
  limit(n: number) { this.max = n; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }
  // single()은 한 줄이 아니면 오류입니다.
  single() { this.mode = "one"; return this; }

  private where(params: unknown[]) {
    if (!this.filters.length) return "";
    const parts = this.filters.map((f) => {
      const c = ident(f.col);
      if (f.op === "in") { params.push(f.val); return `${c} = any($${params.length})`; }
      if (f.val === null) return f.op === "=" ? `${c} is null` : `${c} is not null`;
      params.push(f.val);
      return `${c} ${f.op} $${params.length}`;
    });
    return ` where ${parts.join(" and ")}`;
  }
  private cleanCols() { return this.cols.replace(/\s+/g, "") === "*" ? "*" : this.cols.split(",").map((c) => ident(c.trim())).join(","); }

  private sql(): { text: string; params: unknown[] } {
    const params: unknown[] = [];
    const t = `public.${ident(this.table)}`;
    const rows = Array.isArray(this.values) ? this.values : this.values ? [this.values] : [];
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    let inner: string;
    if (this.op === "select") {
      inner = `select ${this.cleanCols()} from ${t}${this.where(params)}`;
      if (this.orders.length) inner += ` order by ${this.orders.map((o) => `${ident(o.col)} ${o.asc ? "asc" : "desc"}`).join(", ")}`;
      if (this.max !== null) inner += ` limit ${Math.max(0, Math.floor(this.max))}`;
      return { text: `select to_jsonb(r) as j from (${inner}) r`, params };
    }
    let dml: string;
    if (this.op === "insert" || this.op === "upsert") {
      const placeholders = rows.map((r) => `(${keys.map((k) => { params.push(r[k] === undefined ? null : r[k]); return `$${params.length}`; }).join(",")})`).join(",");
      dml = keys.length ? `insert into ${t} (${keys.map(ident).join(",")}) values ${placeholders}` : `insert into ${t} default values`;
      if (this.op === "upsert") {
        const conflict = (this.opts.onConflict ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        const target = conflict.length ? `(${conflict.map(ident).join(",")})` : "";
        const sets = keys.filter((k) => !conflict.includes(k)).map((k) => `${ident(k)} = excluded.${ident(k)}`);
        dml += this.opts.ignoreDuplicates || !sets.length ? ` on conflict ${target} do nothing` : ` on conflict ${target} do update set ${sets.join(", ")}`;
      }
    } else if (this.op === "update") {
      const sets = keys.map((k) => { params.push(rows[0]![k]); return `${ident(k)} = $${params.length}`; });
      dml = `update ${t} set ${sets.join(", ")}${this.where(params)}`;
    } else {
      dml = `delete from ${t}${this.where(params)}`;
    }
    return { text: `with q as (${dml} returning ${this.returning ? this.cleanCols() : "*"}) select to_jsonb(q) as j from q`, params };
  }

  private async run(): Promise<Result> {
    try {
      const { text, params } = this.sql();
      const res = await this.db.query<{ j: Record<string, unknown> }>(text, params);
      const rows = res.rows.map((r) => r.j);
      const wantsData = this.op === "select" || this.returning;
      if (this.mode) {
        if (rows.length === 1) return { data: rows[0], error: null };
        if (rows.length === 0 && this.mode === "maybe") return { data: null, error: null };
        return { data: null, error: { code: "PGRST116", message: `JSON object requested, multiple (or no) rows returned (${rows.length})` } };
      }
      return { data: wantsData ? rows : null, error: null };
    } catch (e) {
      return fail(e);
    }
  }
  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, bad);
  }
}
export interface FakeUser { id: string; email: string }
export function createFakeSupabase(db: PGlite, tokens: Record<string, FakeUser>) {
  return {
    from: (table: string) => new Query(db, table),
    async rpc(fn: string, args: Record<string, unknown> = {}): Promise<Result> {
      try {
        const names = Object.keys(args);
        const params = names.map((n) => args[n]);
        const call = `public.${ident(fn)}(${names.map((n, i) => `${ident(n)} => $${i + 1}`).join(",")})`;
        if (VOID_FUNCTIONS.has(fn)) { await db.query(`select ${call}`, params); return { data: null, error: null }; }
        const res = await db.query<{ j: unknown }>(`select to_jsonb(r) as j from ${call} r`, params);
        return { data: res.rows.map((r) => r.j), error: null };
      } catch (e) { return fail(e); }
    },
    auth: {
      async getUser(token: string) {
        const user = tokens[token];
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { status: 401, message: "invalid" } };
      },
      admin: {
        async createUser(input: { email: string; user_metadata?: { name?: string } }) {
          try {
            const exists = await db.query("select 1 from auth.users where email = $1", [input.email]);
            if (exists.rows.length) return { data: { user: null }, error: { status: 422, message: "exists" } };
            const res = await db.query<{ id: string }>(
              "insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data) values (gen_random_uuid(),$1,$2,'{}') returning id",
              [input.email, JSON.stringify(input.user_metadata ?? {})]);
            return { data: { user: { id: res.rows[0]!.id } }, error: null };
          } catch (e) { return { data: { user: null }, error: { status: 500, message: String(e) } }; }
        },
      },
    },
  };
}
