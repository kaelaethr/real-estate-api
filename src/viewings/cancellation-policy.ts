// Viewing cancellation policy (handoff 3.3), decided only from timestamps
import type { StrikeReason } from '../generated/prisma/client.js';

export const HOUR_MS = 60 * 60 * 1000;
export const MIN_BOOKING_NOTICE_HOURS = 3; // book at least 3 hours ahead
export const MAX_BOOKING_AHEAD_DAYS = 90;
export const GRACE_PERIOD_HOURS = 1; // free cancellation 1 hour after booking
export const FREE_CANCEL_HOURS_BEFORE = 48; // more than 48 h before: free
export const LAST_MINUTE_HOURS = 2; // less than 2 h before: last minute

export interface Penalty {
  reason: Extract<StrikeReason, 'LATE_CANCEL' | 'LAST_MINUTE_CANCEL'>;
  points: 1 | 2;
}

// graceStart is when the person committed: the booking time (created_at)
// for a consumer, the confirmation time (confirmed_at) for a professional
export function cancellationPenalty(
  cancelledAt: Date,
  scheduledAt: Date,
  graceStart: Date,
): Penalty | null {
  // Within 1 hour after booking/confirming: grace period, no points
  if (
    cancelledAt.getTime() - graceStart.getTime() <=
    GRACE_PERIOD_HOURS * HOUR_MS
  )
    return null;
  const hoursBefore = (scheduledAt.getTime() - cancelledAt.getTime()) / HOUR_MS;
  if (hoursBefore > FREE_CANCEL_HOURS_BEFORE) return null; // normal
  if (hoursBefore >= LAST_MINUTE_HOURS)
    return { reason: 'LATE_CANCEL', points: 1 };
  return { reason: 'LAST_MINUTE_CANCEL', points: 2 };
}
