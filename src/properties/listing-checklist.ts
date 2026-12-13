// The submit-for-review checklist (handoff 3.2). A listing can go from
// DRAFT to PENDING_REVIEW only when this returns no problems.
import type { Prisma, VerificationStatus } from '../generated/prisma/client.js';

export const MIN_LISTING_PHOTOS = 3;

// An area as stored (Decimal) or as sent (string); null when not filled
type Area = Prisma.Decimal | string | null;

export interface ChecklistInput {
  floorArea: Area;
  lotArea: Area;
  bedrooms: number | null;
  bathrooms: number | null;
  propertyType: {
    requiresFloorArea: boolean;
    requiresLotArea: boolean;
    requiresRooms: boolean;
  };
  photoCount: number;
  professionalStatus: VerificationStatus;
}

export function listingChecklistProblems(listing: ChecklistInput): string[] {
  const problems: string[] = [];
  const { propertyType: type } = listing;

  // 1. The fields this property type needs
  if (type.requiresFloorArea && listing.floorArea == null)
    problems.push('floorArea is required for this property type.');
  if (type.requiresLotArea && listing.lotArea == null)
    problems.push('lotArea is required for this property type.');
  if (
    type.requiresRooms &&
    (listing.bedrooms == null || listing.bathrooms == null)
  )
    problems.push(
      'bedrooms and bathrooms are required for this property type.',
    );

  // 2. At least 3 photos
  if (listing.photoCount < MIN_LISTING_PHOTOS)
    problems.push(
      `Add at least ${MIN_LISTING_PHOTOS} photos (this listing has ${listing.photoCount}).`,
    );

  // 3. A verified professional
  if (listing.professionalStatus !== 'VERIFIED')
    problems.push(
      'Your professional account must be verified by an admin first.',
    );

  return problems;
}
