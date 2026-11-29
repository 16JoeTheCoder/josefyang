/** Shared CORS and response helpers for /api/public/v1/* (same policy as the posts feed since Phase 0). */
export const ORIGIN_OK = /^(https:\/\/([a-z0-9-]+\.)*josefyang\.com|http:\/\/localhost:\d+)$/;

export function cors(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") ?? "";
  const h: Record<string, string> = { Vary: "Origin" };
  if (ORIGIN_OK.test(origin)) { h["Access-Control-Allow-Origin"] = origin; h["Access-Control-Allow-Methods"] = "GET, OPTIONS"; h["Access-Control-Allow-Headers"] = "Content-Type, If-None-Match"; h["Access-Control-Expose-Headers"] = "ETag"; h["Access-Control-Max-Age"] = "86400"; }
  return h;
}

export function jsonError(request: Request, status: number, error: string, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors(request), ...extra } });
}
