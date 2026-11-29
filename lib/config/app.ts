export function appUrl(): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

/** Per-call price of monera's verification service, USD₮ atomic (6 dp). Default 0.01 USD₮. */
export const X402_PRICE_ATOMIC = BigInt(process.env.X402_PRICE_ATOMIC ?? "10000");
/** Ceiling the agent will ever pay for one call, regardless of budget. */
export const X402_MAX_PRICE_ATOMIC = BigInt(process.env.X402_MAX_PRICE_ATOMIC ?? "50000");
