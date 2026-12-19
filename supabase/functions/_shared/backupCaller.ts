// Who may start backup-to-google-sheets (2026-12-19): pg_cron with the service key, or a logged-in active Admin /
// Super Admin. Everyone else gets 401 / 403 before the body, the database or the Sheet is touched.
//
// pg_cron sends "Authorization: Bearer <service key from Vault>". Supabase's gateway logs that key as "minted" into an
// internal service_role token and does not document which of the two the function sees, so both are accepted: the key
// itself (Authorization or apikey), or a service_role token whose signature checks out against this project's own keys
// (SUPABASE_JWKS). Headers alone are never trusted.
import { resolveCallingEmployeeId } from "./auth.ts";

type Env = (name: string) => string | undefined;

function serviceKeys(env: Env): string[] {
  const keys = [env("SUPABASE_SERVICE_ROLE_KEY")];
  try {
    keys.push(...Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}")) as string[]);
  } catch {
    // not JSON = only the key above
  }
  return keys.filter((k): k is string => typeof k === "string" && k.length >= 20);
}

// Same time whatever the first different character is.
function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length);
  return diff === 0;
}

const bytes = (b64url: string) => Uint8Array.from(atob(b64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function isSignedServiceToken(token: string, env: Env, nowMs: number): Promise<boolean> {
  try {
    const [h, p, s, more] = token.split(".");
    if (!h || !p || !s || more !== undefined) return false;
    const text = (part: string) => JSON.parse(new TextDecoder().decode(bytes(part)));
    const header = text(h), claims = text(p);
    if (header.alg !== "ES256" || claims.role !== "service_role" || !(claims.exp * 1000 > nowMs)) return false;
    const jwks = JSON.parse(env("SUPABASE_JWKS") || "{}");
    const keys = (Array.isArray(jwks) ? jwks : jwks.keys || []).filter((k: JsonWebKey & { kid?: string }) => k.kty === "EC" && k.crv === "P-256" && (!header.kid || k.kid === header.kid));
    for (const k of keys) {
      const key = await crypto.subtle.importKey("jwk", { kty: k.kty, crv: k.crv, x: k.x, y: k.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      if (await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes(s), new TextEncoder().encode(`${h}.${p}`))) return true;
    }
  } catch {
    // unreadable token = not a service token
  }
  return false;
}

export async function isServiceCaller(req: Request, env: Env, nowMs = Date.now()): Promise<boolean> {
  const tokens = [req.headers.get("Authorization")?.replace(/^Bearer\s+/i, ""), req.headers.get("apikey"), req.headers.get("sb-api-key")]
    .map((t) => (t || "").trim()).filter(Boolean);
  const keys = serviceKeys(env);
  if (tokens.some((t) => keys.some((k) => sameText(t, k)))) return true;
  for (const t of tokens) if (await isSignedServiceToken(t, env, nowMs)) return true;
  return false;
}

const refuse = (status: number, message: string) =>
  new Response(JSON.stringify({ success: false, message }), { status, headers: { "Content-Type": "application/json" } });

// null = allowed; a Response = send it back and stop.
// deno-lint-ignore no-explicit-any
export async function refuseBackupCaller(req: Request, makeDb: () => any, env: Env): Promise<Response | null> {
  if (await isServiceCaller(req, env)) return null;
  if (!req.headers.get("Authorization")) return refuse(401, "Missing authorization header");
  const db = makeDb();
  const auth = await resolveCallingEmployeeId(req, db, {});
  if (auth.errorResponse) return auth.errorResponse.status === 401 ? refuse(401, "Invalid or expired session") : refuse(403, "Admin access required");
  const { data: caller } = await db.from("employees").select("role, is_active").eq("id", auth.employeeId).single();
  if (caller?.is_active !== true || (caller.role !== "admin" && caller.role !== "super_admin")) return refuse(403, "Admin access required");
  return null;
}
