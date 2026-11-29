// Live check against Celo mainnet. Run with: LIVE=1 NODE_USE_ENV_PROXY=1 npx vitest run tests/live
import { describe, expect, it } from "vitest";
import { incomingTransfers, publicClient } from "@/lib/blockchain/client";
import { USDT_CELO } from "@/lib/config/chain";

describe.skipIf(!process.env.LIVE)("live: incoming transfer scan over the RPC's 5,000-block limit", () => {
  it("scans 20,000 blocks in chunks without the RPC refusing", async () => {
    const latest = await publicClient().getBlockNumber();
    const logs = await incomingTransfers(USDT_CELO, "0xf10E161027410128E63E75D0200Fb6d34b2db243", latest - 20_000n, latest);
    console.log(`found ${logs.length} USDT transfers into the USDT0 bridge (Textile address book) in the last 20,000 blocks`, logs[0]?.hash ?? "");
    expect(Array.isArray(logs)).toBe(true);
  }, 60_000);
});
