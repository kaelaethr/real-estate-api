import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

// Marks a route as reachable without logging in. Every other route is
// protected by the global JwtAuthGuard (default deny).
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
