import { describe, expect, it } from "vitest";
import fs from "node:fs";

// Mainnet evidence (txs 0x98168447…, 0x3dd1e34c…): an Altana session key's USDT approval is reset to 0
// by the wallet at the end of the same execution, so a separate swap transaction can never use it.
// The agent must approve and swap in ONE execute call, as manual conversion already does (tx 0x54526aed…).
describe("agent conversion is one wallet action", () => {
  const src = fs.readFileSync("lib/agent/run.ts", "utf8");
  it("approval and swap go in one executeAgentCalls batch; no separate approval execution", () => {
    expect(src).toMatch(/calls\.push\(\{ to: a\.to as Address, data: a\.data as Hex, value: 0n \}\);\s*\n\s*calls\.push\(\{ to: s\.to/);
    expect((src.match(/executeAgentCalls\(r, /g) ?? []).length).toBe(1);
    expect(src).not.toMatch(/executeAgentCall\(r, \{ to: a\.to/);
  });
  it("a refusal before sending is reported as nothing moved, not retried", () => {
    expect(src).toContain("The network refused this conversion before sending it, so nothing moved.");
  });
});
