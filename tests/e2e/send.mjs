// Send page E2E on a new (unfunded) mainnet wallet: real balances (zero), address checks,
// paste, amount checks, mobile layout and navigation. Nothing is signed or sent.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "test-results/send";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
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

// Navigation
check("Send is in the main navigation next to Receive", (await page.locator('nav[aria-label="Main"]').first().innerText()).replace(/\s+/g, " ").includes("Receive Send Convert"));
await page.getByRole("link", { name: "Send", exact: true }).first().click();
await page.waitForURL("**/send");
await page.waitForSelector("text=Choose what to send");

// Step 1: real balances
await page.waitForSelector('[role="radiogroup"] [role="radio"]', { timeout: 30000 });
const list = await page.locator('[role="radiogroup"]').innerText();
check("token list shows name, symbol and live balance", list.includes("USDT") && list.includes("Tether US dollar") && list.includes("0 USDT") && list.includes("cNGN"));
check("step 2 waits for a token", (await page.locator("#to").isDisabled()));
await page.locator('[role="radio"]', { hasText: "USDT" }).first().click();

// Step 2: address checks
const msg = async () => (await page.locator("section", { hasText: "Enter where to send it" }).innerText());
await page.fill("#to", "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE");
check("TRON address: network not supported", (await msg()).includes("This network is not supported by monera"));
await page.fill("#to", "0x04A3232874eF2B1D37DD22c52E70075d34e71A1e");
check("typo caught by checksum", (await msg()).includes("Please check this wallet address"));
await page.fill("#to", "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e");
check("token contract refused", (await msg()).includes("not a person's wallet"));
check("amount waits for a valid address", await page.locator("#amount").isDisabled());
await page.evaluate(() => navigator.clipboard.writeText("0x1111111111111111111111111111111111111111"));
await page.getByRole("button", { name: "Paste address" }).click();
await page.waitForFunction(() => document.querySelector("#to")?.value?.startsWith("0x1111"), null, { timeout: 5000 }).catch(() => {});
check("paste fills the address", (await page.inputValue("#to")) === "0x1111111111111111111111111111111111111111");
check("valid address accepted", (await msg()).includes("Address looks valid"));
check("Celo-only warning shown", (await msg()).includes("monera sends on the Celo network only"));

// Step 3: amount
await page.fill("#amount", "5");
const s3 = await page.locator("section", { hasText: "Enter the amount" }).innerText();
check("shows available balance", s3.includes("Available: 0 USDT"));
check("not enough funds message", s3.includes("You don't have enough funds for this transfer and its network fee."));
check("network fee explained", s3.includes("small charge paid to the Celo network"));
check("send maximum disabled at zero balance", await page.getByRole("button", { name: "Send maximum" }).isDisabled());
check("review disabled until everything is valid", await page.getByRole("button", { name: "Review transfer" }).isDisabled());
await page.fill("#amount", "1.0000001");
check("too many decimals explained", (await page.locator("section", { hasText: "Enter the amount" }).innerText()).includes("at most 6 decimal places"));
await page.screenshot({ path: `${OUT}/d-send.png`, fullPage: true });

// Server refuses too (no client trust)
const api = await page.evaluate(async () => (await fetch("/api/send/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", to: "0x1111111111111111111111111111111111111111", amount: "5", chainId: 42220 }) })).json());
check("server checks the live balance", api.code === "insufficient", JSON.stringify(api));
const api2 = await page.evaluate(async () => (await fetch("/api/send/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", to: "0x1111111111111111111111111111111111111111", amount: "5", chainId: 1 }) })).json());
check("server refuses other networks", api2.code === "unsupported_network");
const anon = await browser.newContext();
const ap = await anon.newPage();
await ap.goto(`${BASE}/`);
check("send API needs passkey sign-in", (await ap.evaluate(async () => (await fetch("/api/send/balances")).status)) === 401);

// Mobile
const m = await browser.newContext({ ...devices["iPhone 13"] });
await m.addCookies(await ctx.cookies());
const mp = await m.newPage();
await mp.goto(`${BASE}/send`, { waitUntil: "networkidle" });
await mp.waitForSelector('[role="radiogroup"] [role="radio"]', { timeout: 30000 });
await mp.locator('[role="radio"]', { hasText: "USDT" }).first().click();
await mp.fill("#to", "0x1111111111111111111111111111111111111111");
await mp.fill("#amount", "5");
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check("no horizontal scroll on /send (mobile)", overflow <= 1, `${overflow}px`);
const navText = await mp.locator('nav[aria-label="Main"].fixed').innerText();
check("mobile navigation includes Send", navText.includes("Send"));
await mp.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await mp.waitForTimeout(400);
const btn = await mp.getByRole("button", { name: "Review transfer" }).boundingBox();
const nav = await mp.locator('nav[aria-label="Main"].fixed').boundingBox();
check("review button clear of the bottom navigation", btn && nav && btn.y + btn.height <= nav.y);
await mp.screenshot({ path: `${OUT}/m-send.png`, fullPage: true });
for (const p of ["/dashboard", "/receive", "/convert", "/activity"]) {
  await mp.goto(`${BASE}${p}`, { waitUntil: "networkidle" });
  await mp.waitForTimeout(800);
  const o = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`six-item bottom nav fits on ${p}`, o <= 1, `${o}px`);
}
await mp.screenshot({ path: `${OUT}/m-nav.png` });

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
