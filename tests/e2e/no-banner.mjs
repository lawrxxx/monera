// The storage warning banner is gone from every page, even when storage isn't durable.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3000";
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
// Force the "not durable" state the production site is in.
await page.route("**/api/wallet", async (r) => { const res = await r.fetch(); const j = await res.json().catch(() => null); if (!j || !res.ok()) return r.fulfill({ response: res }); j.storage = { driver: "file", durable: false }; r.fulfill({ response: res, json: j }); });
await page.goto(`${BASE}/start`, { waitUntil: "networkidle" });
await page.getByText("Create a new wallet").click();
await page.getByRole("button", { name: "Yes, create a new wallet" }).click();
await page.waitForSelector('[role="radio"]', { timeout: 90000 });
await page.getByRole("radio", { name: /Nigeria/ }).click();
await page.getByText("Use this currency").click();
await page.waitForURL("**/receive", { timeout: 30000 });
for (const p of ["/dashboard", "/receive", "/send", "/convert", "/automatic", "/automatic/limits", "/activity", "/settings"]) {
  await page.goto(`${BASE}${p}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const t = await page.locator("body").innerText();
  check(`no storage banner on ${p}`, !t.includes("Automatic conversion only runs while monera is open") && !t.includes("only works while monera is open"));
}
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
