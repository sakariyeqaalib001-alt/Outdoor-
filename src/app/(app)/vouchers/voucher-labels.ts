/** Badge colours for a campaign's phase and a voucher's status (Voucher Management). Display only. */
export const PHASE_BADGE = { upcoming: "pending", running: "approved", ended: "reversed" } as const;
export const VOUCHER_BADGE = { unallocated: "reversed", allocated: "pending", distributed: "active", redeemed: "approved", revoked: "rejected" } as const;
