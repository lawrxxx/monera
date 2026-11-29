// Automatic conversion page: desktop + mobile layout, settings save and load,
// and the review summary. Nothing is signed on-chain.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "test-results/automatic";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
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

// Intro page
await page.goto(`${BASE}/automatic`, { waitUntil: "networkidle" });
const body = await page.locator("main").innerText();
check("intro copy shown", body.includes("Let monera handle currency conversion for you. When you receive USDT, monera checks the available exchange rate"));
check("control points shown", ["stop automatic conversion at any time", "only converts when your conditions are met", "receiving payments whether automatic conversion is on or off", "doesn't reverse conversions"].every((t) => body.includes(t)));
await page.screenshot({ path: `${OUT}/d-automatic.png`, fullPage: true });

// Limits form
await page.goto(`${BASE}/automatic/limits`, { waitUntil: "networkidle" });
const form = await page.locator("main").innerText();
for (const label of ["The lowest exchange rate you'll accept", "Only convert when you have at least this amount", "The most monera can convert at once", "Convert whatever amount is available, even if the full amount cannot be exchanged"]) check(`label: ${label}`, form.includes(label));
check("units beside amounts", form.includes("cNGN per 1 USDT") && (form.match(/\bUSDT\b/g) ?? []).length >= 5);
check("extra checks hidden when the service isn't available", !form.includes("Extra transaction checks"));
await page.waitForSelector("text=Today's estimated rate", { timeout: 30000 }).then(() => check("today's estimated rate shown", true)).catch(() => check("today's estimated rate shown", false));
await page.screenshot({ path: `${OUT}/d-limits.png`, fullPage: true });

// Validation in plain words
await page.fill("#min", "50"); await page.fill("#max", "10");
await page.getByRole("button", { name: "Review before turning on" }).click();
check("invalid min/max explained", await page.getByText("The minimum amount can't be more than the most monera converts at once.").isVisible());

// Save + review summary
await page.fill("#floor", "1300"); await page.fill("#min", "2"); await page.fill("#max", "40"); await page.fill("#cap", "60");
await page.getByRole("switch").click(); // partial -> off
await page.getByRole("button", { name: "Review before turning on" }).click();
await page.waitForSelector("text=Check before you turn it on", { timeout: 30000 });
const rev = await page.locator("main").innerText();
const want = ["USDT on the Celo network", "cNGN (Nigerian naira)", "1,300 cNGN per 1 USDT", "2 USDT", "40 USDT", "Not allowed", "Automatic conversion expires", "60 USDT per day"];
check("review summary lists every setting", want.every((t) => rev.includes(t)), want.filter((t) => !rev.includes(t)).join(", "));
check("clear confirmation action", await page.getByRole("button", { name: "Confirm and turn on" }).isVisible());
await page.waitForFunction(() => !document.body.innerText.includes("Checking…"), null, { timeout: 60000 }).catch(() => {});
await page.screenshot({ path: `${OUT}/d-review.png`, fullPage: true });

// Saved and loaded back
await page.goto(`${BASE}/automatic/limits`, { waitUntil: "networkidle" });
const vals = await Promise.all(["#floor", "#min", "#max"].map((s) => page.inputValue(s)));
check("settings load back after reload", vals.join("|") === "1300|2|40", vals.join("|"));
check("partial setting loads back", (await page.getByRole("switch").getAttribute("aria-checked")) === "false");
await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
check("same values on the settings page", (await page.inputValue("#floor")) === "1300" && (await page.inputValue("#min")) === "2" && (await page.inputValue("#max")) === "40");

// Mobile
const m = await browser.newContext({ ...devices["iPhone 13"] });
await m.addCookies(await ctx.cookies());
const mp = await m.newPage();
for (const [path, name] of [["/automatic", "m-automatic"], ["/automatic/limits", "m-limits"]]) {
  await mp.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await mp.waitForTimeout(1500);
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`no horizontal scroll on ${path} (mobile)`, overflow <= 1, `${overflow}px`);
  await mp.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
}
await mp.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await mp.waitForTimeout(400);
const btn = await mp.getByRole("button", { name: "Review before turning on" }).boundingBox();
const nav = await mp.locator('nav[aria-label="Main"].fixed').boundingBox();
check("primary action not covered by the bottom navigation", btn && nav && btn.y + btn.height <= nav.y, `button bottom ${btn && Math.round(btn.y + btn.height)}, nav top ${nav && Math.round(nav.y)}`);
await mp.screenshot({ path: `${OUT}/m-limits-bottom.png` });
await mp.getByRole("button", { name: "Review before turning on" }).click();
await mp.waitForSelector("text=Check before you turn it on", { timeout: 30000 });
await mp.waitForTimeout(1500);
const ov2 = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check("no horizontal scroll on review (mobile)", ov2 <= 1, `${ov2}px`);
await mp.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await mp.waitForTimeout(400);
const cb = await mp.getByRole("button", { name: "Confirm and turn on" }).boundingBox();
const nav2 = await mp.locator('nav[aria-label="Main"].fixed').boundingBox();
check("confirm action not covered by the bottom navigation", cb && nav2 && cb.y + cb.height <= nav2.y);
await mp.screenshot({ path: `${OUT}/m-review.png`, fullPage: true });

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
