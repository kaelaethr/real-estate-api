import { corsOptions, parseOrigins } from './cors.js';

describe('parseOrigins', () => {
  it('reads one origin or a comma-separated list', () => {
    expect(parseOrigins('https://kayahomes.example.com')).toEqual([
      'https://kayahomes.example.com',
    ]);
    expect(
      parseOrigins(' https://a.example.com , http://localhost:5173 ,'),
    ).toEqual(['https://a.example.com', 'http://localhost:5173']);
  });

  it('writes each origin the way browsers send it', () => {
    expect(parseOrigins('https://KayaHomes.Example.com/')).toEqual([
      'https://kayahomes.example.com',
    ]);
    expect(parseOrigins('https://a.example.com:443')).toEqual([
      'https://a.example.com',
    ]);
  });

  it('allows no origin when unset or blank', () => {
    expect(parseOrigins(undefined)).toEqual([]);
    expect(parseOrigins('  ')).toEqual([]);
  });

  it.each([
    ['not a url'],
    ['kayahomes.example.com'], // no scheme
    ['https://a.example.com/app'], // a path
    ['https://a.example.com?x=1'],
    ['ftp://a.example.com'],
    ['*'],
  ])('rejects %s', (value) => {
    expect(() => parseOrigins(value)).toThrow(/^FRONTEND_URL must be/);
  });

  it('never puts the value in the error message', () => {
    expect(() => parseOrigins('https://secret-site.example.com/path')).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('secret-site'),
      }),
    );
  });
});

describe('corsOptions', () => {
  it('allows every origin in development', () => {
    expect(
      corsOptions({ NODE_ENV: 'development', FRONTEND_URL: '' }).origin,
    ).toBe(true);
  });

  it('allows only the FRONTEND_URL origins elsewhere', () => {
    for (const NODE_ENV of ['production', 'test', undefined]) {
      expect(
        corsOptions({
          NODE_ENV,
          FRONTEND_URL: 'https://a.example.com,https://b.example.com',
        }).origin,
      ).toEqual(['https://a.example.com', 'https://b.example.com']);
    }
    expect(corsOptions({ NODE_ENV: 'production' }).origin).toEqual([]);
  });
});
