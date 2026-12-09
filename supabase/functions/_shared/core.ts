// Shared helpers for the Stage 8 edge functions. Pure TypeScript, no Deno-only APIs,
// so they can be unit-tested with Node (see ../tests). Secrets are read ONLY from
// server-side environment variables via deps.env — never from the request.

export interface RpcResult { data: unknown; error: { message: string } | null }
export interface Deps {
  env: (key: string) => string | undefined;
  rpc: (fn: string, args: Record<string, unknown>) => Promise<RpcResult>;
  fetch: typeof fetch;
  now: () => number;
  /** keep running after the response is sent (EdgeRuntime.waitUntil on Supabase) */
  background: (p: Promise<unknown>) => void;
}

function allowedOrigins(deps: Deps): string[] {
  const configured = (deps.env("ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return Array.from(new Set([...configured, "https://derya-capital.vercel.app"]));
}

export const MAX_BODY_BYTES = 16 * 1024;

export function corsHeaders(req: Request, deps: Deps): Record<string, string> {
  const allowed = allowedOrigins(deps);
  const origin = req.headers.get("origin") ?? "";
  const h: Record<string, string> = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "600",
  };
  if (origin && allowed.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

export function json(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...cors },
  });
}

export function originAllowed(req: Request, deps: Deps): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  return allowedOrigins(deps).includes(origin);
}
