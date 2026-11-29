import { beforeEach, describe, expect, it, vi } from "vitest";

// Minimal localStorage + location for the browser modules.
class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const ls = new MemStorage();
vi.stubGlobal("localStorage", ls);
vi.stubGlobal("location", { hostname: "monera.test" });
const sdkCalls: string[] = [];
vi.mock("@altananetwork/sdk", () => ({
  CELO: {},
  createClient: () => ({
    createPasskeyWallet: async () => {
      sdkCalls.push("create");
      return { address: "0x2222222222222222222222222222222222222222", signer: { credential: { kind: "webauthn", id: "new", publicKey: "0x04bb", rpId: "monera.test" } } };
    },
  }),
}));

const b = await import("@/lib/altana/browser");
const lp = await import("@/lib/prefs/local");

const A = { address: "0x1111111111111111111111111111111111111111" as const, credential: { kind: "webauthn" as const, id: "cred-a", publicKey: "0x04aa" as const, rpId: "monera.test" } };

beforeEach(() => {
  ls.clear();
  sdkCalls.length = 0;
});

describe("what the browser stores", () => {
  it("keeps only public wallet data, and survives a reload (same storage)", () => {
    b.saveWallet(A);
    const raw = [...ls.m.values()].join(" ");
    expect(raw).not.toMatch(/privateKey|seed|mnemonic|secret/i);
    expect(b.loadStoredWallet()).toEqual(A);
    expect(b.knownWallets()).toEqual([A]);
  });

  it("reads wallets saved by the previous version", () => {
    ls.setItem("monera:wallet:v1", JSON.stringify(A));
    expect(b.knownWallets()).toEqual([A]);
  });

  it("ignores corrupt entries instead of treating the device as empty-and-new", () => {
    ls.setItem("monera:wallet:v1", "{not json");
    ls.setItem("monera:wallets:v1", JSON.stringify([{ address: "nope" }, A]));
    expect(b.loadStoredWallet()).toBeNull();
    expect(b.knownWallets()).toEqual([A]);
  });

  it("never creates a wallet over an existing one without explicit confirmation", async () => {
    b.saveWallet(A);
    await expect(b.createPasskeyWallet()).rejects.toBeInstanceOf(b.ExistingWalletError);
    expect(sdkCalls).toEqual([]); // the SDK was never asked to create
    const second = await b.createPasskeyWallet({ confirmedAdditional: true });
    expect(second.address).toBe("0x2222222222222222222222222222222222222222");
    expect(b.knownWallets().map((w) => w.address)).toEqual([second.address, A.address]); // the first stays reachable
  });

  it("restores the wallet from the server's verified record after browser data was cleared", () => {
    const w = b.restoreFromRecord({ address: A.address, passkeyPublicKey: A.credential.publicKey, credentialId: A.credential.id, rpId: "monera.test" });
    expect(w).toEqual(A);
    expect(b.loadStoredWallet()).toEqual(A);
    expect(b.restoreFromRecord({ address: A.address, passkeyPublicKey: "0x04", credentialId: "x", rpId: "other.site" })).toBeNull();
  });

  it("keeps preferences and UI settings per wallet", () => {
    const p = { wallet: A.address, corridorId: "celo-usdt-idrx", rateFloor: "", autoConvert: true, minConvertAmount: "1", maxConvertAmount: "100", allowPartial: true, notifyEmail: false, updatedAt: "" };
    lp.saveLocalPrefs(p);
    expect(lp.loadLocalPrefs(A.address.toUpperCase().replace("0X", "0x"))?.corridorId).toBe("celo-usdt-idrx");
    expect(lp.loadLocalPrefs("0x3333333333333333333333333333333333333333")).toBeNull();
    expect(lp.prefsBody(p)).not.toHaveProperty("wallet");
    lp.saveUi("activity-filter", "conversions");
    expect(lp.loadUi("activity-filter", "all")).toBe("conversions");
  });
});
