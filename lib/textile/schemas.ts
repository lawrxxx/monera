import { z } from "zod";

const atomic = z.string().regex(/^\d+$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);

export const noQuoteReason = z.enum(["no_makers_online", "no_restricted_liquidity", "no_valid_quote"]).or(z.string());

const liquidity = {
  reason: noQuoteReason.optional(),
  availableSellAmount: atomic.optional(),
  availableBuyAmount: atomic.optional(),
  availableComplete: z.boolean().optional(),
  reservedUntil: z.string().optional(),
  retryAfterMs: z.number().optional(),
};

export const previewSchema = z.object({
  status: z.enum(["preview", "no_quote"]),
  sellAmount: atomic.optional(),
  buyAmount: atomic.optional(),
  feeAmount: atomic.optional(),
  takerPays: atomic.optional(),
  rateRay: atomic.optional(),
  ...liquidity,
});
export type Preview = z.infer<typeof previewSchema>;

export const preparedTx = z.object({ to: address, data: hex, value: z.string().default("0"), chainId: z.number() });
export type PreparedTx = z.infer<typeof preparedTx>;

export const firmQuoteSchema = z.object({
  rfqId: z.string(),
  claimToken: z.string().optional(),
  status: z.enum(["quoted", "no_quote"]),
  route: z.string().optional(),
  quote: z
    .object({
      sellAmount: atomic,
      buyAmount: atomic,
      feeAmount: atomic,
      takerPays: atomic,
      rateRay: atomic.optional(),
      expiresAt: z.string(),
      orderDeadline: z.string(),
      latestOrderDeadline: z.string().optional(),
      reactor: address,
      spender: address.optional(),
      taker: address,
      orders: z.array(z.object({ sellAmount: atomic, buyAmount: atomic, feeAmount: atomic.optional(), maker: address.optional() }).passthrough()).optional(),
    })
    .passthrough()
    .optional(),
  transactions: z.object({ approval: preparedTx, swap: preparedTx.optional() }).optional(),
  ...liquidity,
});
export type FirmQuote = z.infer<typeof firmQuoteSchema>;

export const rfqStatusSchema = z
  .object({
    rfqId: z.string(),
    status: z.enum(["soliciting", "quoted", "no_quote", "submitted", "filled", "failed", "expired"]),
    sellAmount: atomic.optional(),
    buyAmount: atomic.optional(),
    txHash: z.string().nullable().optional(),
    failReason: z.string().nullable().optional(),
    filledAt: z.string().nullable().optional(),
  })
  .passthrough();
export type RfqStatus = z.infer<typeof rfqStatusSchema>;
