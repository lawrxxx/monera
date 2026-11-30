import { describe, expect, it, vi } from "vitest";
import type { PendingPasskey } from "@/lib/altana/browser";

const listeners: Record<string, () => void> = {};
vi.stubGlobal("window", { addEventListener: (t: string, f: () => void) => (listeners[t] = f) });
let now = 10_000;
vi.stubGlobal("performance", { now: () => now });
const get = vi.fn(async () => ({ id: "cred" }) as unknown as Credential);
vi.stubGlobal("navigator", { credentials: { get } });
vi.mock("@altananetwork/sdk", () => ({}));

const b = await import("@/lib/altana/browser");

describe("passkey prompt needs a fresh tap", () => {
  it("calls WebAuthn directly right after a tap", async () => {
    const seen: unknown[] = [];
    const off = b.onPasskeyGate((p) => seen.push(p));
    listeners.pointerdown!();
    now += 200;
    const before = get.mock.calls.length;
    await b.__gatedGet({ publicKey: {} as never });
    expect(get.mock.calls.length).toBe(before + 1);
    expect(seen).toEqual([]);
    off();
  });

  it("after a slow preparation, asks for one more tap and starts WebAuthn inside it", async () => {
    let pending: PendingPasskey | null = null;
    const off = b.onPasskeyGate((p) => (pending = p));
    listeners.pointerdown!();
    now += 5_000; // relay preparation took seconds
    const before = get.mock.calls.length;
    const p = b.__gatedGet({ publicKey: {} as never });
    expect(get.mock.calls.length).toBe(before); // not called yet: it would be blocked without a gesture
    expect(pending).not.toBeNull();
    pending!.run();
    expect(get.mock.calls.length).toBe(before + 1); // called synchronously inside the tap
    await expect(p).resolves.toEqual({ id: "cred" });
    expect(pending).toBeNull();
    off();
  });

  it("cancel rejects like a declined prompt", async () => {
    let pending: PendingPasskey | null = null;
    const off = b.onPasskeyGate((p) => (pending = p));
    now += 5_000;
    const p = b.__gatedGet({ publicKey: {} as never });
    pending!.cancel();
    await expect(p).rejects.toMatchObject({ name: "NotAllowedError" });
    off();
  });
});

describe("signing deadline (confirmed rate expiry)", () => {
  it("never opens the passkey prompt after the deadline", async () => {
    const before = get.mock.calls.length;
    await expect(b.withSignDeadline(Date.now() - 1, () => b.__gatedGet({ publicKey: {} as never }))).rejects.toThrow("sign_deadline_passed");
    expect(get.mock.calls.length).toBe(before);
  });
  it("refuses at the 'Ready to approve' tap if the rate expired while the sheet was open", async () => {
    let pending: PendingPasskey | null = null;
    const off = b.onPasskeyGate((p) => (pending = p));
    now += 10_000;
    const deadline = Date.now() + 50;
    const p = b.withSignDeadline(deadline, () => b.__gatedGet({ publicKey: {} as never }));
    await new Promise((r) => setTimeout(r, 80));
    const before = get.mock.calls.length;
    pending!.run();
    await expect(p).rejects.toThrow("sign_deadline_passed");
    expect(get.mock.calls.length).toBe(before);
    off();
  });
});
