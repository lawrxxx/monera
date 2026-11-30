/**
 * ERC-8021 attribution for monera's Celo transactions.
 *
 * monera's wallet actions go through the Altana SDK, which appends one
 * ERC-8021 tag to every transaction it sends: `altana` plus the app codes
 * passed as `appCode`, placed on the last call that has data (for a
 * conversion, Textile's transactions.swap call). Indexers read only the last
 * tag, so monera never appends a second one itself, and Textile's own tag is
 * kept off (includeAttribution: false).
 *
 * Codes: "monera" (the app) and the builder code issued to this project's
 * owner by Celo. Format checked against @celo/attribution-tags in tests.
 */
export const CELO_BUILDER_CODE = "celo_e97672462153";
export const APP_CODES = ["monera", CELO_BUILDER_CODE] as const;
