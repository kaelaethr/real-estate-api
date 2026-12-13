// Penalty policy (handoff 3.4 and decision 7), in one place
export const STRIKE_EXPIRY_DAYS = 90;

// Consumers: 3 active points → no bookings for 30 days
export const CONSUMER_BAN_POINTS = 3;
export const BOOKING_BAN_DAYS = 30;

// Professionals: 3 = warning, 5 = suspension, 7 = lose VERIFIED
export const PRO_WARNING_POINTS = 3;
export const PRO_SUSPENSION_POINTS = 5;
export const PRO_LOSE_VERIFIED_POINTS = 7;

export const DAY_MS = 24 * 60 * 60 * 1000;

export type Consequence =
  'booking-ban' | 'warning' | 'suspended' | 'verification-removed' | null;

// What a user's active points lead to. Pure, so it's unit-tested on its own.
export function consequenceFor(
  role: string,
  activePoints: number,
): Consequence {
  if (role === 'CONSUMER')
    return activePoints >= CONSUMER_BAN_POINTS ? 'booking-ban' : null;
  if (role === 'PROFESSIONAL') {
    if (activePoints >= PRO_LOSE_VERIFIED_POINTS) return 'verification-removed';
    if (activePoints >= PRO_SUSPENSION_POINTS) return 'suspended';
    if (activePoints >= PRO_WARNING_POINTS) return 'warning';
  }
  return null;
}
