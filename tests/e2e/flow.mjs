// Browser E2E with a virtual WebAuthn authenticator (no real device, no funds).
// Covers: landing, passkey wallet creation through the real Altana relay,
// passkey sign-in verified by the server, currency choice, receive page,
// agent permission review including the relay's live grant quote, demo mode,
// and mobile layouts. Run against `next start` on :3000.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "test-results/screens";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
page.on("pageerror", (e) => console.log("pageerror:", e.message));

// Landing
await page.goto(BASE, { waitUntil: "networkidle" });
check("landing headline", (await page.locator("h1").innerText()).includes("receive globally."));
await page.waitForSelector("text=Live", { timeout: 30000 }).catch(() => {});
check("landing shows live corridors", (await page.locator("table tbody tr").count()) >= 6);
await page.screenshot({ path: `${OUT}/01-landing.png`, fullPage: true });

// Create a passkey wallet
await page.goto(`${BASE}/start`, { waitUntil: "networkidle" });
await page.screenshot({ path: `${OUT}/02-start.png` });
await page.getByText("Create a new wallet").click();
await page.getByRole("button", { name: "Yes, create a new wallet" }).click();
await page.waitForSelector("text=Which currency do you want to hold?", { timeout: 90000 }).then(() => check("passkey wallet created + server sign-in", true)).catch(async (e) => { check("passkey wallet created + server sign-in", false, e.message); await page.screenshot({ path: `${OUT}/err-start.png` }); });
await page.waitForSelector('[role="radio"]', { timeout: 30000 });
await page.screenshot({ path: `${OUT}/03-currency.png` });
await page.getByRole("radio", { name: /Nigeria/ }).click();
await page.getByText("Use this currency").click();
await page.waitForURL("**/receive", { timeout: 30000 }).then(() => check("currency saved -> receive", true)).catch(() => check("currency saved -> receive", false));
await page.waitForSelector("text=Your receiving address");
const addr = (await page.locator("p.break-all").first().innerText()).trim();
check("receiving address shown", /^0x[0-9a-fA-F]{40}$/.test(addr), addr);
check("QR rendered", (await page.locator('[role="img"] svg').count()) === 1);
await page.screenshot({ path: `${OUT}/04-receive.png`, fullPage: true });

// Dashboard
await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
await page.waitForSelector("text=Waiting to be converted");
check("overview shows local balance + USDT waiting", (await page.locator("text=cNGN").count()) > 0 && (await page.locator("text=What to do next").count()) === 1);
await page.screenshot({ path: `${OUT}/05-dashboard.png`, fullPage: true });

// Convert (live Textile preview)
await page.goto(`${BASE}/convert`, { waitUntil: "networkidle" });
await page.fill("#amt", "20");
await page.waitForSelector("text=Estimate only", { timeout: 30000 }).then(() => check("convert shows live estimate (labelled as estimate)", true)).catch(() => check("convert shows live estimate (labelled as estimate)", false));
check("convert blocked with plain reason when balance is 0", (await page.locator("text=You don't have enough USDT available for this conversion.").count()) > 0);
await page.screenshot({ path: `${OUT}/06-convert.png`, fullPage: true });

// Agent: prepare + live grant quote (nothing signed on-chain)
await page.goto(`${BASE}/agent`, { waitUntil: "networkidle" });
check("/agent redirects to /automatic", page.url().endsWith("/automatic"));
await page.getByRole("link", { name: "Turn on automatic conversion", exact: true }).click();
await page.waitForURL("**/automatic/limits");
await page.getByRole("button", { name: "Review before turning on" }).click();
await page.waitForSelector("text=Check before you turn it on", { timeout: 30000 });
await page.waitForFunction(() => !document.body.innerText.includes("Checking…"), null, { timeout: 60000 }).catch(() => {});
const costText = await page.locator('section[aria-labelledby="fees"]').innerText();
const reg = await page.getByTestId("registration-fee").innerText();
check("grant priced by Altana relay", /CELO/.test(costText), costText.replace(/\s+/g, " ").slice(0, 300));
const celo = Number(reg.replace(/[^\d.]/g, ""));
check("registration fee is a sane CELO amount (not trillions)", /CELO$/.test(reg) && celo > 0 && celo < 100, reg);
check("registration fee shown separately from the network fee", (await page.getByTestId("network-fee").count()) === 1);
await page.screenshot({ path: `${OUT}/07-agent-review.png`, fullPage: true });

// Settings + activity
await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
await page.fill("#floor", "1400");
await page.getByText("Save preferences").click();
await page.waitForSelector("text=Preferences saved.", { timeout: 15000 }).then(() => check("settings saved", true)).catch(() => check("settings saved", false));
await page.fill("#min", "50");
await page.fill("#max", "10");
await page.getByText("Save preferences").click();
await page.waitForSelector("text=The minimum per conversion can't be more than the maximum.", { timeout: 15000 }).then(() => check("invalid settings rejected", true)).catch(() => check("invalid settings rejected", false));
await page.screenshot({ path: `${OUT}/08-settings.png`, fullPage: true });
await page.goto(`${BASE}/activity`, { waitUntil: "networkidle" });
await page.screenshot({ path: `${OUT}/09-activity.png`, fullPage: true });

// Demo (simulated)
await page.goto(`${BASE}/demo`, { waitUntil: "networkidle" });
await page.getByText("Run simulation").click();
await page.waitForSelector("text=Session revoked");
check("demo labels every step simulated", (await page.locator("text=Simulated").count()) >= 10);
await page.screenshot({ path: `${OUT}/10-demo.png`, fullPage: true });

// Auth: a new context has no cookie -> API refuses
const anon = await browser.newContext();
const ap = await anon.newPage();
await ap.goto(`${BASE}/demo`);
const status = await ap.evaluate(async () => (await fetch("/api/wallet")).status);
check("API refuses without passkey sign-in", status === 401);

// Mobile layouts
const mobile = await browser.newContext({ ...devices["iPhone 13"] });
const mp = await mobile.newPage();
for (const [path, name] of [["/", "m-landing"], ["/demo", "m-demo"], ["/start", "m-start"]]) {
  await mp.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`no horizontal scroll on ${path} (mobile)`, overflow <= 1, `overflow ${overflow}px`);
  await mp.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
}
// Mobile app pages with the signed-in cookie
const cookies = await ctx.cookies();
const mobile2 = await browser.newContext({ ...devices["iPhone 13"] });
await mobile2.addCookies(cookies);
const mp2 = await mobile2.newPage();
for (const [path, name] of [["/dashboard", "m-dashboard"], ["/receive", "m-receive"], ["/automatic", "m-automatic"], ["/automatic/limits", "m-limits"], ["/convert", "m-convert"], ["/activity", "m-activity"], ["/settings", "m-settings"]]) {
  await mp2.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await mp2.waitForTimeout(1500);
  const overflow = await mp2.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`no horizontal scroll on ${path} (mobile)`, overflow <= 1, `overflow ${overflow}px`);
  await mp2.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
}
await mp2.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
check("mobile bottom navigation visible", await mp2.locator('nav[aria-label="Main"].fixed').isVisible());
check("settings reachable on mobile", await mp2.getByRole("link", { name: "Settings" }).isVisible());
await mp2.locator('nav[aria-label="Main"].fixed').getByText("Automatic").click();
await mp2.waitForURL("**/automatic");
check("bottom nav navigates", mp2.url().endsWith("/automatic"));
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
