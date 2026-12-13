import { consequenceFor } from './strike-policy.js';

describe('consequenceFor', () => {
  it('bans a consumer from booking at 3 active points', () => {
    expect(consequenceFor('CONSUMER', 2)).toBeNull();
    expect(consequenceFor('CONSUMER', 3)).toBe('booking-ban');
  });

  it('warns, suspends, then removes verification for professionals', () => {
    expect(consequenceFor('PROFESSIONAL', 2)).toBeNull();
    expect(consequenceFor('PROFESSIONAL', 3)).toBe('warning');
    expect(consequenceFor('PROFESSIONAL', 5)).toBe('suspended');
    expect(consequenceFor('PROFESSIONAL', 7)).toBe('verification-removed');
  });
});
