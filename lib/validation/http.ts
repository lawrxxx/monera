import "server-only";
import type { z } from "zod";

export async function parseJson<T extends z.ZodType>(req: Request, schema: T): Promise<{ data: z.infer<T> } | { response: Response }> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return { response: Response.json({ error: "Request body must be JSON." }, { status: 400 }) };
  }
  const r = schema.safeParse(body);
  if (!r.success) return { response: Response.json({ error: "Invalid request.", issues: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 }) };
  return { data: r.data };
}

/** Never leak internals: log server-side, return a short message. */
export function serverError(e: unknown, publicMessage = "Something went wrong. Nothing was sent on-chain by this request.") {
  console.error("[monera]", e);
  return Response.json({ error: publicMessage }, { status: 500 });
}

export const json = (data: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
