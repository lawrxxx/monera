import { describe, expect, it, beforeAll } from "vitest";
import { deriveSessionPrivateKey, sessionIdentity, liveSession } from "@/lib/altana/server";
import { buildPermissions } from "@/lib/altana/permissions";
import type { AgentSessionRecord } from "@/types/session";

beforeAll(() => {
  process.env.AGENT_MASTER_SECRET = "test-secret-test-secret-test-secret-123";
});
const W = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E" as const;

describe("session key derivation", () => {
  it("is deterministic per wallet + nonce", () => expect(deriveSessionPrivateKey(W, "n1")).toBe(deriveSessionPrivateKey(W, "n1")));
  it("differs across nonces and wallets", () => {
    expect(deriveSessionPrivateKey(W, "n1")).not.toBe(deriveSessionPrivateKey(W, "n2"));
    expect(deriveSessionPrivateKey(W, "n1")).not.toBe(deriveSessionPrivateKey("0x000000000000000000000000000000000000dEaD", "n1"));
  });
  it("rebuilds a session the SDK accepts", () => {
    const id = sessionIdentity(W, "n1");
    const r = { id: "s", wallet: W, keyNonce: "n1", sessionAddress: id.address, sessionPublicKey: id.publicKey, permissions: buildPermissions(5_000_000n, "day"), expiry: 2_000_000_000, x402BudgetAtomic: "0", x402SpentAtomic: "0", spendCapAtomic: "5000000", spendPeriod: "day", status: "active", createdAt: "", paused: false } satisfies AgentSessionRecord;
    const s = liveSession(r);
    expect(s.walletAddress).toBe(W);
    expect(s.permissions.spend?.[0]?.limit).toBe(5_000_000n);
  });
  it("refuses a record whose key does not match", () => {
    const id = sessionIdentity(W, "n1");
    const r = { id: "s", wallet: W, keyNonce: "other", sessionAddress: id.address, sessionPublicKey: id.publicKey, permissions: buildPermissions(5_000_000n, "day"), expiry: 2_000_000_000, x402BudgetAtomic: "0", x402SpentAtomic: "0", spendCapAtomic: "5000000", spendPeriod: "day", status: "active", createdAt: "", paused: false } satisfies AgentSessionRecord;
    expect(() => liveSession(r)).toThrow();
  });
});
