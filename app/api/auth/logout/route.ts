import { clearWalletCookie } from "@/lib/security/auth";

export async function POST() {
  await clearWalletCookie();
  return Response.json({ ok: true });
}
