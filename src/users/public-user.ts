import type { Prisma } from '../generated/prisma/client.js';

// The user fields that may appear in an API response. Selecting them
// explicitly means passwordHash can't leak, even if a field is added later.
export const publicUserSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  role: true,
  accountStatus: true,
  emailVerifiedAt: true,
  createdAt: true,
  professionalProfile: {
    select: {
      licenseNumber: true,
      agencyName: true,
      phone: true,
      verificationStatus: true,
    },
  },
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{
  select: typeof publicUserSelect;
}>;
