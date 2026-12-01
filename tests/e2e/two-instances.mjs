// Run with a second server on :3001 that has its own empty store (see header comment).
// Two server instances with separate stores (like Vercel without Redis). Set up on A, act on B.
import { createRequire } from "node:module";
const require = createRequire("/home/user/monera/package.json");
const { chromium, devices } = require("playwright");
const A = "http://localhost:3000", B = "http://localhost:3001";
const b = await chromium.launch(); const ctx = await b.newContext({ ...devices["iPhone 13"] }); const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page); await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await page.goto(`${A}/start`, { waitUntil: "networkidle" });
await page.getByText("Create a new wallet").click(); await page.getByRole("button", { name: "Yes, create a new wallet" }).click();
await page.waitForSelector('[role="radio"]', { timeout: 90000 }); await page.getByRole("radio", { name: /Nigeria/ }).click(); await page.getByText("Use this currency").click();
await page.waitForURL("**/receive");
await page.goto(`${A}/automatic/limits`, { waitUntil: "networkidle" });
await page.fill("#floor", "1440"); await page.fill("#keep", "2.5"); await page.fill("#min", "1"); await page.fill("#max", "2"); await page.fill("#cap", "5");
await page.getByRole("button", { name: "Review before turning on" }).click(); await page.waitForSelector("text=Check before you turn it on");
const results = [];
const check = (n, ok, x = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"} ${n}${x ? " — " + x : ""}`); };
// Instance B has never seen this wallet. Clear the browser copy too, so only the signed cookie can help.
await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("monera:prefs") || k.startsWith("monera:session")) localStorage.removeItem(k); });
const run = await page.evaluate(async (B) => { const r = await fetch(`${B}/api/agent/run`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ trigger: "manual" }) }).catch((e) => ({ status: 0, json: async () => ({ err: String(e) }) })); return { status: r.status, body: await r.json() }; }, B);
console.log("direct cross-origin call:", JSON.stringify(run));
await page.goto(`${B}/settings`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
check("instance B shows the settings saved on A", (await page.inputValue("#floor")) === "1440" && (await page.inputValue("#keep")) === "2.5" && (await page.inputValue("#max")) === "2", [await page.inputValue("#floor"), await page.inputValue("#keep"), await page.inputValue("#max")].join("|"));
const r2 = await page.evaluate(async () => { const r = await fetch(`/api/agent/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trigger: "manual" }) }); return r.json(); });
check("agent run on B passes the settings check", r2.code !== "prefs_missing", JSON.stringify(r2));
check("…and stops only because this test wallet never granted access", r2.code === "session_missing");
await b.close();
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
