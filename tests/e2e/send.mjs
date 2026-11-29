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

// Step 1: compact picker with real balances
await page.waitForSelector('button[aria-haspopup="listbox"]', { timeout: 30000 });
const picker = page.locator('button[aria-haspopup="listbox"]');
check("a stablecoin is preselected with its balance shown", /USDT[\s\S]*Available\s*0 USDT/.test(await picker.innerText()), (await picker.innerText()).replace(/\s+/g, " "));
check("network shown compactly", (await page.locator("section", { hasText: "Choose what to send" }).innerText()).includes("Celo network · 10 stablecoins"));
await picker.click();
const opts = page.locator('[role="listbox"] [role="option"]');
check("all supported stablecoins listed with balances", (await opts.count()) === 10 && (await page.locator('[role="listbox"]').innerText()).includes("0 cNGN"));
check("selected stablecoin highlighted", (await page.locator('[role="option"][aria-selected="true"]').innerText()).includes("USDT"));
await page.getByLabel("Search stablecoins").fill("naira");
check("search filters the list", (await opts.count()) === 1 && (await opts.first().innerText()).includes("cNGN"));
await opts.first().locator("button").click();
check("choosing closes the list and shows the choice", (await page.locator('[role="listbox"]').count()) === 0 && (await picker.innerText()).includes("cNGN"));
await picker.click();
await page.keyboard.press("Escape");
check("Escape closes the list", (await page.locator('[role="listbox"]').count()) === 0);
await picker.click();
await page.locator('[role="option"]', { hasText: "Tether" }).locator("button").click();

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
await page.waitForTimeout(300);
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
await mp.waitForSelector('button[aria-haspopup="listbox"]', { timeout: 30000 });
const s1 = await mp.locator("section", { hasText: "Choose what to send" }).boundingBox();
check("step 1 is compact on mobile", s1 && s1.height <= 170, `${s1 && Math.round(s1.height)}px tall`);
const vh = mp.viewportSize().height;
const navM = await mp.locator('nav[aria-label="Main"].fixed').boundingBox();
const rv = await mp.getByRole("button", { name: "Review transfer" }).boundingBox();
check("next action visible without scrolling, above the bottom navigation", rv && navM && rv.y >= 0 && rv.y + rv.height <= navM.y && rv.y < vh, `button ${rv && Math.round(rv.y)}–${rv && Math.round(rv.y + rv.height)}, nav top ${navM && Math.round(navM.y)}`);
const amountTop = await mp.locator("#amount").boundingBox();
check("amount field reachable within ~1.5 screens", amountTop && amountTop.y < vh * 1.5, `${amountTop && Math.round(amountTop.y)}px of ${vh}`);
await mp.screenshot({ path: `${OUT}/m-send-top.png` });
await mp.locator('button[aria-haspopup="listbox"]').click();
await mp.waitForTimeout(700);
const navM2 = await mp.locator('nav[aria-label="Main"].fixed').boundingBox();
const bar = await mp.getByRole("button", { name: "Review transfer" }).boundingBox();
const lb = await mp.locator('[role="listbox"]').boundingBox();
check("open list fits above the action bar and bottom navigation", lb && navM2 && bar && lb.y >= 0 && lb.y + lb.height <= Math.min(navM2.y, bar.y - 8), `list ${lb && Math.round(lb.y)}–${lb && Math.round(lb.y + lb.height)}, action ${bar && Math.round(bar.y)}, nav ${navM2 && Math.round(navM2.y)}`);
check("open list still shows several stablecoins", lb && lb.height >= 5 * 40, `${lb && Math.round(lb.height)}px`);
const rowH = await mp.locator('[role="option"]').first().boundingBox();
check("rows compact but tappable (≥36px)", rowH && rowH.height >= 36 && rowH.height <= 48, `${rowH && Math.round(rowH.height)}px`);
const fontPx = await mp.locator('[role="option"] span').nth(1).evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
check("token text not too small (≥14px)", fontPx >= 14, `${fontPx}px`);
await mp.screenshot({ path: `${OUT}/m-send-picker.png` });
await mp.keyboard.press("Escape");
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
check("review button clear of the bottom navigation at the end of the page", btn && nav && btn.y + btn.height <= nav.y);
const lastText = await mp.locator("text=small charge paid to the Celo network").boundingBox();
check("last content not hidden behind the action bar", lastText && btn && lastText.y + lastText.height <= btn.y);
const pageH = await mp.evaluate(() => document.documentElement.scrollHeight);
check("whole send form is short on mobile", pageH <= vh * 2.2, `${pageH}px (viewport ${vh}px)`);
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
