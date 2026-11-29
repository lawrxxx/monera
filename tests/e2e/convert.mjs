// Convert page: real Textile estimate, plus the screens for "no rate" and "exchange unavailable".
// The two failure cases intercept /api/textile/preview in the browser to force each outcome; nothing is converted.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "test-results/convert";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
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

const main = async () => (await page.locator("main").textContent()).replace(/\s+/g, " ");

// 1. Real estimate from Textile
await page.goto(`${BASE}/convert`, { waitUntil: "networkidle" });
await page.fill("#amt", "10");
await page.waitForSelector("text=Estimate only", { timeout: 30000 }).catch(() => {});
let t = await main();
const rate = /Estimated exchange rate\s*([\d,.]+) cNGN per USDT/.exec(t);
check("live estimate shows a real rate from Textile", Boolean(rate) && Number(rate[1].replace(/,/g, "")) > 100, rate?.[1] ?? t.slice(0, 200));
check("status says Estimate when there is one", /Rate status\s*Estimate/.test(t));

// 2. No quote (Textile answered, nobody offering)
await page.route("**/api/textile/preview", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ corridorId: "celo-usdt-cngn", status: "no_quote", reason: "no_makers_online", rate: null, at: new Date().toISOString() }) }));
await page.fill("#amt", "11");
await page.waitForSelector("text=No exchange rate right now", { timeout: 15000 }).catch(() => {});
t = await main();
check("no quote: plain reason shown", t.includes("No exchange partners are offering this currency right now."));
check("no quote: no estimate or rate shown", !t.includes("Estimate only") && !/Rate status\s*Estimate/.test(t) && /Estimated exchange rate\s*Not available/.test(t) && t.includes("No rate available"));
check("no quote: estimate fine print hidden", !t.includes("Estimates can change"));
await page.screenshot({ path: `${OUT}/no-quote.png`, fullPage: true });

// 3. Exchange error
await page.unroute("**/api/textile/preview");
await page.route("**/api/textile/preview", (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The exchange isn't responding right now. Your funds are safe. Try again in a moment.", code: "exchange_unreachable" }) }));
await page.fill("#amt", "12");
await page.waitForSelector("text=Exchange rates unavailable", { timeout: 15000 }).catch(() => {});
t = await main();
check("error: clear message", t.includes("The exchange isn't responding right now."));
check("error: no estimate or rate shown", !t.includes("Estimate only") && !/Rate status\s*Estimate/.test(t) && t.includes("No rate available"));
const btn = page.getByRole("button", { name: "Get confirmed rate" });
if (await btn.count()) check("error: 'Get confirmed rate' disabled", await btn.isDisabled());
await page.screenshot({ path: `${OUT}/error.png`, fullPage: true });

// Mobile
const m = await browser.newContext({ ...devices["iPhone 13"] });
await m.addCookies(await ctx.cookies());
const mp = await m.newPage();
await mp.goto(`${BASE}/convert`, { waitUntil: "networkidle" });
await mp.fill("#amt", "10");
await mp.waitForSelector("text=Estimate only", { timeout: 30000 }).catch(() => {});
const o = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check("mobile convert: estimate shown, no sideways scroll", (await mp.locator("main").innerText()).includes("Estimate only") && o <= 1, `${o}px`);
await mp.screenshot({ path: `${OUT}/m-convert.png`, fullPage: true });

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
