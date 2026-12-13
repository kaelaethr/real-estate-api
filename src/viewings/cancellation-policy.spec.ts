import { cancellationPenalty, HOUR_MS } from './cancellation-policy.js';

// Times in hours from a fixed start, to keep the cases readable
const at = (hours: number) => new Date(Date.UTC(2027, 0, 1) + hours * HOUR_MS);

describe('cancellationPenalty', () => {
  const booked = at(0);

  it('is free within 1 hour after booking, even right before the viewing', () => {
    expect(cancellationPenalty(at(0.5), at(3), booked)).toBeNull();
    expect(cancellationPenalty(at(1), at(3), booked)).toBeNull();
  });

  it('is free more than 48 hours before the viewing', () => {
    expect(cancellationPenalty(at(10), at(60), booked)).toBeNull();
  });

  it('gives 1 point between 2 and 48 hours before', () => {
    expect(cancellationPenalty(at(12), at(60), booked)).toEqual({
      reason: 'LATE_CANCEL',
      points: 1,
    });
    expect(cancellationPenalty(at(10), at(12), booked)).toEqual({
      reason: 'LATE_CANCEL',
      points: 1,
    });
  });

  it('gives 2 points less than 2 hours before', () => {
    expect(cancellationPenalty(at(10.5), at(12), booked)).toEqual({
      reason: 'LAST_MINUTE_CANCEL',
      points: 2,
    });
  });

  it('counts a professional’s grace hour from the confirmation', () => {
    // Booked at 0, confirmed at 20, viewing at 30
    const confirmed = at(20);
    expect(cancellationPenalty(at(20.5), at(30), confirmed)).toBeNull();
    expect(cancellationPenalty(at(21.5), at(30), confirmed)).toEqual({
      reason: 'LATE_CANCEL',
      points: 1,
    });
  });

  it('never lets the grace hour cover a last-minute cancellation', () => {
    // A professional confirms 30 minutes before and cancels 10 minutes before
    const confirmed = at(21.5);
    expect(cancellationPenalty(at(21.83), at(22), confirmed)).toEqual({
      reason: 'LAST_MINUTE_CANCEL',
      points: 2,
    });
    // ...while the grace hour still applies further ahead
    expect(cancellationPenalty(at(21.83), at(30), confirmed)).toBeNull();
  });
});
