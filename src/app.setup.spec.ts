import { trustProxyHops } from './app.setup.js';

describe('trustProxyHops', () => {
  it('defaults to one hop', () => {
    expect(trustProxyHops(undefined)).toBe(1);
    expect(trustProxyHops('')).toBe(1);
    expect(trustProxyHops('  ')).toBe(1);
  });

  it('takes a whole number from 0 to 5', () => {
    expect(trustProxyHops('0')).toBe(0);
    expect(trustProxyHops('2')).toBe(2);
    expect(trustProxyHops('5')).toBe(5);
  });

  it('falls back to one hop for anything else', () => {
    for (const value of ['-1', '6', '1.5', 'true', 'two']) {
      expect(trustProxyHops(value)).toBe(1);
    }
  });
});
