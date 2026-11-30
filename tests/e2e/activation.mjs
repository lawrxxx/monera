// First-time activation notice on a brand-new (unactivated) mainnet wallet. Nothing is signed or sent.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
import fs from "node:fs";
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "test-results/activation";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
page.on("console", (m) => m.text().includes("activation quote") && console.log("browser:", m.text().slice(0, 400)));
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

// Onboarding lands on Receive
await page.waitForSelector("text=Activate your wallet (one time)", { timeout: 30000 }).then(() => check("onboarding shows the activation notice", true)).catch(() => check("onboarding shows the activation notice", false));
await page.waitForFunction(() => !document.body.innerText.includes("checking the current amount"), null, { timeout: 60000 }).catch(() => {});
const t = (await page.locator("#activation-title").locator("..").innerText()).replace(/\s+/g, " ");
const amt = /about ([\d.]+) CELO right now/.exec(t);
check("shows the current amount from Altana's quote", Boolean(amt), amt?.[1] ?? t.slice(0, 200));
for (const [n, s] of [["one time, not per conversion", "It is not a fee on every conversion"], ["fund first", "Add the CELO to your wallet first"], ["USDT after", "network fees for conversions are paid in USDT"], ["amount may change", "The exact amount can change"], ["balance shown", "Your CELO: 0.00 CELO"]]) check(`explains: ${n}`, t.includes(s));
await page.screenshot({ path: `${OUT}/receive.png`, fullPage: true });

await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
await page.waitForSelector("text=Activate your wallet (one time)", { timeout: 30000 }).then(() => check("notice on /dashboard", true)).catch(() => check("notice on /dashboard", false));
for (const p of ["/convert", "/send"]) {
  await page.goto(`${BASE}${p}`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=One-time activation:", { timeout: 30000 }).then(() => check(`short notice on ${p}`, true)).catch(() => check(`short notice on ${p}`, false));
}
await page.getByText("One-time activation:").click();
check("short notice expands to the full explanation", await page.getByText("Altana's registration only accepts CELO").isVisible());
const m = await browser.newContext({ ...devices["iPhone 13"] });
await m.addCookies(await ctx.cookies());
const mp = await m.newPage();
await mp.goto(`${BASE}/receive`, { waitUntil: "networkidle" });
await mp.waitForSelector("text=Activate your wallet (one time)", { timeout: 30000 }).catch(() => {});
const o = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check("mobile: no sideways scroll", o <= 1, `${o}px`);
await mp.screenshot({ path: `${OUT}/m-receive.png`, fullPage: true });
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
