// Penalty policy (handoff 3.4 and decision 7), in one place
import type { Role } from '../generated/prisma/client.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const STRIKE_EXPIRY_DAYS = 90;

// Consumers: 3 active points → no bookings for 30 days
export const CONSUMER_BAN_POINTS = 3;
export const BOOKING_BAN_DAYS = 30;

// Professionals: 3 = warning, 5 = 30-day suspension, 7 = lose VERIFIED
export const PRO_WARNING_POINTS = 3;
export const PRO_SUSPENSION_POINTS = 5;
export const PRO_SUSPENSION_DAYS = 30;
export const PRO_LOSE_VERIFIED_POINTS = 7;

export type Consequence =
  'booking-ban' | 'warning' | 'suspended' | 'verification-removed' | null;

// What a user's active points lead to. Pure, so it's unit-tested on its own.
export function consequenceFor(role: Role, activePoints: number): Consequence {
  if (role === 'CONSUMER')
    return activePoints >= CONSUMER_BAN_POINTS ? 'booking-ban' : null;
  if (role === 'PROFESSIONAL') {
    if (activePoints >= PRO_LOSE_VERIFIED_POINTS) return 'verification-removed';
    if (activePoints >= PRO_SUSPENSION_POINTS) return 'suspended';
    if (activePoints >= PRO_WARNING_POINTS) return 'warning';
  }
  return null;
}

// The message a user sees about their standing (GET /api/strikes/mine)
export function consequenceMessage(consequence: Consequence): string | null {
  switch (consequence) {
    case 'booking-ban':
      return `You have ${CONSUMER_BAN_POINTS} or more active strike points, so you can't book viewings for ${BOOKING_BAN_DAYS} days.`;
    case 'warning':
      return `Warning: you have ${PRO_WARNING_POINTS} or more active strike points. At ${PRO_SUSPENSION_POINTS} your account is suspended for ${PRO_SUSPENSION_DAYS} days.`;
    case 'suspended':
      return `You have ${PRO_SUSPENSION_POINTS} or more active strike points: your account was suspended for ${PRO_SUSPENSION_DAYS} days.`;
    case 'verification-removed':
      return `You have ${PRO_LOSE_VERIFIED_POINTS} or more active strike points: your verification was removed.`;
    default:
      return null;
  }
}
