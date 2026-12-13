import { ForbiddenException } from '@nestjs/common';
import type { AccountStatus } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

interface AccountState {
  id: number;
  accountStatus: AccountStatus;
  suspendedUntil: Date | null;
}

// Used at login and by JwtAuthGuard on every request. An automatic 30-day
// suspension (5 strike points) ends by itself: once suspended_until has
// passed, the account is set back to ACTIVE and the request goes through.
// An admin's suspension has no end date and lasts until an admin lifts it.
// Throws 403 for any account that isn't (or is no longer) active.
export async function ensureActiveAccount(
  prisma: PrismaService,
  user: AccountState,
): Promise<void> {
  if (user.accountStatus === 'ACTIVE') return;

  const now = new Date();
  if (
    user.accountStatus === 'SUSPENDED' &&
    user.suspendedUntil &&
    user.suspendedUntil <= now
  ) {
    // Conditional, so an admin's change made meanwhile isn't overwritten
    await prisma.user.updateMany({
      where: {
        id: user.id,
        accountStatus: 'SUSPENDED',
        suspendedUntil: { lte: now },
      },
      data: { accountStatus: 'ACTIVE', suspendedUntil: null },
    });
    user.accountStatus = 'ACTIVE';
    user.suspendedUntil = null;
    return;
  }

  throw new ForbiddenException(
    user.accountStatus === 'SUSPENDED' && user.suspendedUntil
      ? `This account is suspended until ${user.suspendedUntil.toISOString()}.`
      : `This account is ${user.accountStatus.toLowerCase()}.`,
  );
}
