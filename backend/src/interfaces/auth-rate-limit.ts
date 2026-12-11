export interface RateReservation {
  finish(countAttempt: boolean): void;
}

export interface AuthenticationRateLimiter {
  reserve(key: string, limit: number, windowMs: number): RateReservation | { retryAfter: number };
}
