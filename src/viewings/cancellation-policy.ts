// Viewing cancellation policy (handoff 3.3), decided only from timestamps
import type { StrikeReason } from '../generated/prisma/client.js';

export const HOUR_MS = 60 * 60 * 1000;
export const MIN_BOOKING_NOTICE_HOURS = 3; // book at least 3 hours ahead
export const MAX_BOOKING_AHEAD_DAYS = 90;
export const GRACE_PERIOD_HOURS = 1; // free cancellation 1 hour after committing
export const FREE_CANCEL_HOURS_BEFORE = 48; // more than 48 h before: free
export const LAST_MINUTE_HOURS = 2; // less than 2 h before: last minute

// A no-show costs the consumer 2 points. The professional can mark it (or
// mark the viewing completed) only within 48 hours after the viewing; after
// that the daily job marks it COMPLETED.
export const NO_SHOW_POINTS = 2;
export const OUTCOME_WINDOW_HOURS = 48;

export interface Penalty {
  reason: Extract<StrikeReason, 'LATE_CANCEL' | 'LAST_MINUTE_CANCEL'>;
  points: 1 | 2;
}

// For a CONFIRMED viewing. graceStart is when the person committed: the
// booking time (created_at) for a consumer, the confirmation time
// (confirmed_at) for a professional. (Cancelling a REQUESTED viewing, never
// confirmed, is always free; the service doesn't call this for it.)
export function cancellationPenalty(
  cancelledAt: Date,
  scheduledAt: Date,
  graceStart: Date,
): Penalty | null {
  const hoursBefore = (scheduledAt.getTime() - cancelledAt.getTime()) / HOUR_MS;
  const inGracePeriod =
    cancelledAt.getTime() - graceStart.getTime() <=
    GRACE_PERIOD_HOURS * HOUR_MS;

  // The grace hour never covers a last-minute cancellation (section 3.3).
  // For consumers they can't overlap anyway (3-hour booking rule); a
  // professional could otherwise confirm 30 minutes before and cancel free.
  if (inGracePeriod && hoursBefore >= LAST_MINUTE_HOURS) return null;
  if (hoursBefore > FREE_CANCEL_HOURS_BEFORE) return null; // normal
  if (hoursBefore >= LAST_MINUTE_HOURS)
    return { reason: 'LATE_CANCEL', points: 1 };
  return { reason: 'LAST_MINUTE_CANCEL', points: 2 };
}
