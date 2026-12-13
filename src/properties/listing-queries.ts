import type { Prisma } from '../generated/prisma/client.js';

// What a listing looks like in every response
export const propertySelect = {
  id: true,
  title: true,
  description: true,
  price: true,
  floorArea: true,
  lotArea: true,
  bedrooms: true,
  bathrooms: true,
  addressLine: true,
  latitude: true,
  longitude: true,
  rejectionReason: true,
  createdAt: true,
  updatedAt: true,
  propertyType: { select: { id: true, code: true, name: true } },
  typeAndStatus: {
    select: {
      listingType: {
        select: { id: true, code: true, name: true, priceUnit: true },
      },
      listingStatus: { select: { code: true, name: true, isPublic: true } },
    },
  },
  barangay: {
    select: {
      id: true,
      name: true,
      cityMunicipality: {
        select: {
          id: true,
          name: true,
          province: { select: { id: true, name: true } },
        },
      },
    },
  },
  images: {
    orderBy: { displayOrder: 'asc' },
    select: { id: true, imageUrl: true, displayOrder: true },
  },
  professional: {
    select: {
      id: true,
      agencyName: true,
      verificationStatus: true,
      user: { select: { fullName: true } },
    },
  },
} satisfies Prisma.PropertySelect;

// A listing is public (search, detail page, favorites, inquiries, bookings)
// only while its status is public (ACTIVE) AND its professional is still
// verified and active. A suspended or no-longer-verified professional's
// listings disappear at once, and come back when that is lifted.
export const publicListing = {
  typeAndStatus: { listingStatus: { isPublic: true } },
  professional: {
    verificationStatus: 'VERIFIED',
    user: { accountStatus: 'ACTIVE' },
  },
} satisfies Prisma.PropertyWhereInput;
