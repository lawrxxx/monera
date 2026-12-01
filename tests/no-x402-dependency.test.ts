import { describe, expect, it } from "vitest";
import fs from "node:fs";

// Core flows must not depend on x402 (paid checks were removed from automatic conversion).
const CORE = ["lib/agent/run.ts", "lib/conversion/manual.ts", "lib/conversion/reconcile.ts", "app/api/send/prepare/route.ts", "app/api/send/confirm/route.ts", "app/api/convert/prepare/route.ts", "app/api/convert/confirm/route.ts", "app/api/agent/run/route.ts", "app/api/session/prepare/route.ts"];
describe("core flows don't depend on x402", () => {
  it.each(CORE)("%s imports nothing from lib/x402", (f) => {
    expect(fs.readFileSync(f, "utf8")).not.toMatch(/@\/lib\/x402\//);
  });
  it("new automatic-conversion grants carry no x402 approvals unless a budget is set (the UI sends 0)", () => {
    expect(fs.readFileSync("app/api/session/prepare/route.ts", "utf8")).toContain("x402Tokens: x402 > 0n ? [USDT_CELO] : []");
    expect(fs.readFileSync("app/(app)/automatic/limits/page.tsx", "utf8")).toContain('const budget = "0"');
  });
});
