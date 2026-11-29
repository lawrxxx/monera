// Wallet identity E2E: the same wallet must come back after logout, refresh,
// a browser restart, cleared browser data, and on a "new device" that has the
// synced passkey. Logging in must never create a wallet. Uses a virtual
// WebAuthn authenticator and the real Altana relay; moves no funds.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "test-results/identity";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };
const AUTH = { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true };

const browser = await chromium.launch();
async function device() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: AUTH });
  return { ctx, page, cdp, authenticatorId };
}
const addressOnReceive = async (page) => {
  await page.goto(`${BASE}/receive`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Your receiving address", { timeout: 60000 });
  return (await page.locator("p.break-all").first().innerText()).trim();
};
const credCount = async (d) => (await d.cdp.send("WebAuthn.getCredentials", { authenticatorId: d.authenticatorId })).credentials.length;

// 1. Create a wallet and choose a currency + a rate floor
const A = await device();
await A.page.goto(`${BASE}/start`, { waitUntil: "networkidle" });
await A.page.getByText("Create a new wallet").click();
check("creating asks for confirmation first", await A.page.getByText("Create a brand-new wallet?").isVisible());
await A.page.getByRole("button", { name: "Yes, create a new wallet" }).click();
await A.page.waitForSelector("text=Which currency do you want to hold?", { timeout: 90000 });
await A.page.waitForSelector('[role="radio"]', { timeout: 30000 });
await A.page.getByRole("radio", { name: /Indonesia/ }).click();
await A.page.getByText("Use this currency").click();
await A.page.waitForURL("**/receive", { timeout: 30000 });
const addr = await addressOnReceive(A.page);
check("wallet created", /^0x[0-9a-fA-F]{40}$/.test(addr), addr);
await A.page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
await A.page.fill("#floor", "15000");
await A.page.getByText("Save preferences").click();
await A.page.waitForSelector("text=Preferences saved.", { timeout: 15000 });
const passkeys = await credCount(A);

// 2. Logout -> login reconnects the same wallet
await A.page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
await A.page.getByRole("button", { name: "Sign out" }).click();
await A.page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
await A.page.waitForSelector("text=Welcome back", { timeout: 15000 });
check("after logout, login screen names the same wallet", (await A.page.locator("body").innerText()).includes(`${addr.slice(0, 6)}…${addr.slice(-4)}`));
await A.page.getByRole("button", { name: "Continue" }).click();
await A.page.waitForSelector("text=Welcome back", { state: "detached", timeout: 30000 }).catch(() => {});
check("login reconnects the same wallet", (await addressOnReceive(A.page)) === addr);

// 3. Refresh keeps the session
await A.page.reload({ waitUntil: "networkidle" });
check("refresh keeps the same wallet", (await addressOnReceive(A.page)) === addr);

// 3b. Server loses its saved preferences (non-durable storage reset): the browser copy puts them back.
// Only possible against a local server, whose file store this script can edit.
if (/localhost|127\.0\.0\.1/.test(BASE)) {
  const file = ".data/store.json";
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  delete d.kv[`prefs:${addr.toLowerCase()}`];
  fs.writeFileSync(file, JSON.stringify(d));
  await A.page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
  await A.page.waitForTimeout(2500);
  await A.page.reload({ waitUntil: "networkidle" });
  const back = JSON.parse(fs.readFileSync(file, "utf8")).kv[`prefs:${addr.toLowerCase()}`]?.v;
  check("server-side preferences restored from the browser copy", back?.rateFloor === "15000" && back?.corridorId === "celo-usdt-idrx");
}

// 4. Browser restart (cookie + storage persisted via storageState)
const state = await A.ctx.storageState();
const A2ctx = await browser.newContext({ storageState: state });
const A2 = await A2ctx.newPage();
check("browser restart keeps the same wallet", (await addressOnReceive(A2)) === addr);
await A2ctx.close();

// 5. Cleared browser data (cookies + localStorage) -> "Open my wallet" finds it via the passkey; nothing is created
await A.page.evaluate(() => localStorage.clear());
await A.ctx.clearCookies();
await A.page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
await A.page.waitForSelector("text=Open your wallet", { timeout: 15000 });
check("cleared browser offers to open the existing wallet (not create)", (await A.page.getByText("Create a new wallet").count()) === 0);
await A.page.getByRole("button", { name: "Open my wallet" }).click();
await A.page.waitForSelector("text=Open your wallet", { state: "detached", timeout: 60000 }).catch(() => {});
const err5 = await A.page.locator("text=No new wallet was created").count();
if (err5) console.log("recovery error:", await A.page.locator("main").innerText());
check("cleared browser recovers the same wallet", (await addressOnReceive(A.page)) === addr);
check("no extra passkey (wallet) was created", (await credCount(A)) === passkeys, `${passkeys} passkey(s)`);
await A.page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
check("preferences preserved after recovery", (await A.page.inputValue("#floor")) === "15000");
await A.page.screenshot({ path: `${OUT}/recovered-settings.png`, fullPage: true });

// 6. /start on a device that knows the wallet: offers to continue with it
await A.page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
await A.page.getByRole("button", { name: "Sign out" }).click();
await A.page.goto(`${BASE}/start`, { waitUntil: "networkidle" });
check("start page offers the known wallet first", await A.page.getByText(`Continue with wallet ${addr.slice(0, 6)}…${addr.slice(-4)}`).isVisible());
await A.page.screenshot({ path: `${OUT}/start-known.png`, fullPage: true });

// 7. New device with the synced passkey (credential copied, like a password manager would)
const { credentials } = await A.cdp.send("WebAuthn.getCredentials", { authenticatorId: A.authenticatorId });
const B = await device();
for (const c of credentials) await B.cdp.send("WebAuthn.addCredential", { authenticatorId: B.authenticatorId, credential: c });
await B.page.goto(`${BASE}/start`, { waitUntil: "networkidle" });
await B.page.getByText("Open an existing wallet").click();
await B.page.waitForSelector("text=Which currency do you want to hold?", { timeout: 60000 }).catch(async () => console.log("device B:", await B.page.locator("main").innerText()));
check("new device opens the same wallet", (await addressOnReceive(B.page)) === addr);
await B.page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
check("new device sees the same preferences", (await B.page.inputValue("#floor")) === "15000");

// 8. New device with NO passkey: opening fails clearly and creates nothing
const C = await device();
await C.page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
await C.page.waitForSelector("text=Open your wallet", { timeout: 15000 });
await C.page.getByRole("button", { name: "Open my wallet" }).click();
await C.page.waitForSelector('[role="alert"], .text-danger, text=Nothing was changed', { timeout: 30000 }).catch(() => {});
await C.page.waitForTimeout(1500);
const cStatus = await C.page.evaluate(async () => (await fetch("/api/wallet")).status);
check("device without the passkey stays signed out", cStatus === 401);
check("device without the passkey created no wallet", (await credCount(C)) === 0 && (await C.page.evaluate(() => localStorage.length)) === 0);
await C.page.screenshot({ path: `${OUT}/no-passkey.png`, fullPage: true });

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
