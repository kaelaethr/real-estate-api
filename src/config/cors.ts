import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface.js';

const ORIGIN_HINT =
  'FRONTEND_URL must be one origin or a comma-separated list, like https://kayahomes.example.com,http://localhost:5173 (scheme and host, no path).';

// FRONTEND_URL → the exact origins browsers may call the API from.
// "https://Site.com/" becomes "https://site.com", the form browsers send in
// their Origin header. Throws on anything that isn't a plain http(s) origin,
// so a typo stops the app at startup instead of silently blocking the site.
export function parseOrigins(value: string | undefined): string[] {
  const entries = (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.map((entry) => {
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw new Error(ORIGIN_HINT);
    }
    const plainOrigin =
      ['http:', 'https:'].includes(url.protocol) &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password;
    if (!plainOrigin) throw new Error(ORIGIN_HINT);
    return url.origin;
  });
}

// Which websites' JavaScript may call the API (browsers enforce this; Postman,
// curl and other servers send no Origin and aren't affected).
// - development: any origin, so any local frontend port works
// - everywhere else: only the FRONTEND_URL origins; none if it's empty
// No cookies are used (tokens go in the Authorization header), so
// credentials stay off.
export function corsOptions(env: NodeJS.ProcessEnv = process.env): CorsOptions {
  return {
    origin:
      env.NODE_ENV === 'development' ? true : parseOrigins(env.FRONTEND_URL),
    // Lets the frontend read how long to wait after a 429
    exposedHeaders: ['Retry-After'],
    maxAge: 600, // browsers may cache the preflight answer for 10 minutes
  };
}
