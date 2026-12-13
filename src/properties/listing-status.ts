// The listing_statuses codes the app's rules depend on (seeded, read-only).
// Using these constants instead of loose strings lets TypeScript catch typos.
export const ListingStatusCode = {
  DRAFT: 'DRAFT',
  PENDING_REVIEW: 'PENDING_REVIEW',
  ACTIVE: 'ACTIVE',
  REJECTED: 'REJECTED',
  INACTIVE: 'INACTIVE',
  SOLD: 'SOLD',
  RENTED: 'RENTED',
} as const;

export type ListingStatusCode =
  (typeof ListingStatusCode)[keyof typeof ListingStatusCode];

// A professional may edit, and (re)submit, a listing in these statuses.
// To change an ACTIVE listing: mark it INACTIVE, edit it, submit it again.
export const EDITABLE_STATUSES: readonly string[] = [
  ListingStatusCode.DRAFT,
  ListingStatusCode.REJECTED,
  ListingStatusCode.INACTIVE,
];
