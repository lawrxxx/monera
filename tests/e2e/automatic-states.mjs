// Automatic conversion page in each status, on a phone. The session and the
// wallet-contract report are injected into the page's API responses, so this
// is a UI test only: nothing is granted, signed or sent on-chain.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "test-results/automatic-states";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("pageerror:", e.message));
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await page.goto(`${BASE}/start`, { waitUntil: "networkidle" });
await page.getByText("Create a new wallet").click();
await page.getByRole("button", { name: "Yes, create a new wallet" }).click();
await page.waitForSelector('[role="radio"]', { timeout: 90000 });
await page.getByRole("radio", { name: /Nigeria/ }).click();
await page.getByText("Use this currency").click();
await page.waitForURL("**/receive", { timeout: 30000 });

const EXP = 1796205285;
const report = { checkedAt: new Date().toISOString(), verdict: "warning", keyPresent: true, expiry: EXP, spendLimitAtomic: "20000000",
  allowed: [
    { to: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e", selector: "0x095ea7b3", requestedByMonera: true, label: "USD₮ — approve only" },
    { to: "0xa9aa0a64769cbed4d3b1ceb4df01cde915c235b3", selector: "any", requestedByMonera: true, label: "Textile LimitOrderReactor (settlement)" },
    { to: "0xaf140d0416a994aebb3fa6212b16ce6700f09751", selector: "any", requestedByMonera: false, label: "Not requested by monera" }],
  checks: [{ id: "no_transfer", label: "monera can't send your USDT to anyone", result: "pass", detail: "refused" }, { id: "allowlist", label: "Only the contracts you approved", result: "fail", detail: "extra" }] };
const session = (automation, extra = {}) => ({ id: "ss_ui", keyNonce: "0".repeat(32), createdAt: "", status: "active", paused: false, expiry: EXP, spendCapAtomic: "20000000", spendPeriod: "day", x402BudgetAtomic: "0", x402SpentAtomic: "0", sessionAddress: "0x0000000000000000000000000000000000000001", sessionPublicKey: "0x04", keyHash: "0x0ed5039864aefc5faf8fd2848e6d6e4aa8fd74f2f5a3acf6b9ff87c677ab7216", grantTxHash: null, revokeTxHash: null, onChainPresent: true, lastVerifiedAt: null, authority: { limit: "20000000", spent: "0", remaining: "20000000", readable: true }, allowedTargets: [], automation, ...extra });
const states = {
  active: session({ state: "active", canConvert: true, hasAccess: true, reason: "monera converts new USDT when your rule and limits are met." }),
  paused: session({ state: "paused", canConvert: false, hasAccess: true, reason: "paused" }, { paused: true }),
  expired: session({ state: "expired", canConvert: false, hasAccess: false, reason: "expired" }, { status: "expired" }),
  stopped: session({ state: "stopped", canConvert: false, hasAccess: false, reason: "stopped" }, { status: "revoked", onChainPresent: false }),
};
let current = "active";
await page.route("**/api/wallet", async (route) => {
  const res = await route.fetch();
  const j = await res.json();
  j.session = states[current];
  j.prefs = { ...j.prefs, rateFloor: "1440", keepAmount: "1", maxConvertAmount: "10", minConvertAmount: "1", allowPartial: true };
  await route.fulfill({ response: res, json: j });
});
await page.route("**/api/agent/enforcement-test*", (route) => route.fulfill({ json: current === "stopped" ? { ...report, verdict: "revoked", keyPresent: false, allowed: [], checks: [{ id: "key", label: "monera's access key is gone from your wallet", result: "pass", detail: "" }] } : report }));

const labels = { active: "On", paused: "Paused", expired: "Expired", stopped: "Stopped" };
for (const s of Object.keys(states)) {
  current = s;
  await page.goto(`${BASE}/automatic`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="auto-status"]');
  await page.waitForTimeout(800);
  const text = await page.locator("main").innerText();
  check(`${s}: one status label`, (await page.getByTestId("auto-status").innerText()).toLowerCase() === labels[s].toLowerCase());
  check(`${s}: no "turn it on first" contradiction`, !/turn on automatic conversion first/i.test(text));
  const order = ["Conversion status", "Your conversion rule", "Your limits", "Wallet protection", "Expiry and controls"].map((h) => text.indexOf(h));
  check(`${s}: five sections in order`, order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])), order.join(","));
  check(`${s}: rule & limits shown`, ["USDT", "cNGN", "1,440", "Always keep in your wallet", "1 USDT", "10 USDT", "Allowed"].every((t) => text.includes(t)));
  check(`${s}: expiry shown`, /Dec 2026|2026/.test(text));
  const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`${s}: no horizontal scroll`, ov <= 1, `${ov}px`);
  const pause = page.getByRole("button", { name: /Pause conversions|Resume conversions/ });
  const stop = page.getByRole("button", { name: "Stop and remove access" });
  const live = s === "active" || s === "paused";
  check(`${s}: pause/stop only when monera has access`, (await pause.count()) === (live ? 1 : 0) && (await stop.count()) === (live ? 1 : 0));
  if (live) {
    const b = await stop.boundingBox();
    check(`${s}: buttons are thumb-sized (≥44px)`, b && b.height >= 44, `${b?.height}`);
    check(`${s}: pause says it keeps settings; stop says it removes access`, /settings and monera's limited access stay/.test(text) || s === "paused");
  }
  check(`${s}: unrequested contract is flagged`, s === "stopped" || text.includes("Not requested by monera"));
  check(`${s}: pending-transaction note`, text.includes("already sent may still complete"));
  await page.screenshot({ path: `${OUT}/m-${s}.png`, fullPage: true });
}
current = "active";
await page.goto(`${BASE}/automatic`, { waitUntil: "networkidle" });
await page.getByRole("button", { name: "Stop and remove access" }).click();
check("stop asks for confirmation first", await page.getByRole("alertdialog").isVisible());
await page.getByRole("button", { name: "Keep it on" }).click();
check("cancelling keeps it on", (await page.getByRole("alertdialog").count()) === 0);

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
