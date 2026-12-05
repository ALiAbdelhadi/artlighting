import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { headers } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { upstashRest } from "../../upstash-rest.cjs";

/**
 * Rate Limiting Configuration
 * Protects API endpoints from abuse and DDoS attacks
 */

// REDIS_URL or the UPSTASH_REDIS_REST_* pair (see upstash-rest.cjs).
const rest = upstashRest();
const redis = new Redis({ url: rest?.url ?? "", token: rest?.token ?? "" });

/**
 * Different rate limits for different endpoint types
 */
export const rateLimiters = {
  // Strict limit for authentication endpoints (10 requests per minute)
  auth: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(10, "1 m"),
    analytics: false,
    prefix: "ratelimit:auth",
  }),

  // Standard limit for API endpoints (100 requests per minute)
  api: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(100, "1 m"),
    analytics: false,
    prefix: "ratelimit:api",
  }),

  // Stricter limit for write operations (30 requests per minute)
  write: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(30, "1 m"),
    analytics: false,
    prefix: "ratelimit:write",
  }),

  // Very strict limit for order creation (5 requests per minute)
  order: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(5, "1 m"),
    analytics: false,
    prefix: "ratelimit:order",
  }),

  // Lenient limit for read operations (200 requests per minute)
  read: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(200, "1 m"),
    analytics: false,
    prefix: "ratelimit:read",
  }),

  // Reviews (5 per 10 minutes): nobody writes more by hand
  review: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(5, "10 m"),
    analytics: false,
    prefix: "ratelimit:review",
  }),

  // Search endpoints (50 requests per minute)
  search: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(50, "1 m"),
    analytics: false,
    prefix: "ratelimit:search",
  }),

  // Sign-up and password reset, per IP: each call writes an account or sends
  // a mail from the shop's own sender, and nobody needs more by hand.
  authEmail: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(5, "10 m"),
    analytics: false,
    prefix: "ratelimit:auth-email",
  }),

  // Account mails to one address: whoever asks, from however many IPs, one
  // inbox is not sent more than this.
  emailRecipient: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(3, "1 h"),
    analytics: false,
    prefix: "ratelimit:email-recipient",
  }),

  // Every account mail of the day, whoever asked. The last line against a
  // flood from changing IPs and addresses: it keeps the sender's quota and
  // reputation for the order mails.
  emailGlobal: new Ratelimit({
    redis,
    limiter: Ratelimit.fixedWindow(100, "1 d"),
    analytics: false,
    prefix: "ratelimit:email-global",
  }),

  // New guest configuration rows, per IP. Only a row that does not exist yet
  // counts, so a visitor changing options is never held up by it.
  guestConfig: new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(40, "1 h"),
    analytics: false,
    prefix: "ratelimit:guest-config",
  }),

  // New guest configuration rows from everyone: bounds what a flood from
  // changing IPs and cookies can add to the database.
  guestConfigGlobal: new Ratelimit({
    redis,
    limiter: Ratelimit.fixedWindow(1500, "1 h"),
    analytics: false,
    prefix: "ratelimit:guest-config-global",
  }),
};

/**
 * Apply rate limiting to a request
 * Returns null if allowed, NextResponse with 429 if rate limit exceeded
 */
export async function applyRateLimit(
  request: NextRequest,
  limiterType: keyof typeof rateLimiters = "api"
): Promise<NextResponse | null> {
  const ip = getClientIp(request.headers);
  const limiter = rateLimiters[limiterType];

  try {
    const { success, limit, reset, remaining } = await limiter.limit(ip);

    const headers = {
      "X-RateLimit-Limit": limit.toString(),
      "X-RateLimit-Remaining": remaining.toString(),
      "X-RateLimit-Reset": new Date(reset).toISOString(),
    };

    if (!success) {
      return NextResponse.json(
        {
          error: "Too many requests",
          message: "You have exceeded the rate limit. Please try again later.",
          retryAfter: Math.ceil((reset - Date.now()) / 1000),
        },
        {
          status: 429,
          headers,
        }
      );
    }

    return null;
  } catch (error) {
    // If rate limiting fails (e.g., Redis is down), allow the request but log error
    console.error("Rate limiting error:", error);
    return null;
  }
}

/**
 * Middleware wrapper for rate limiting
 * Use this in your API routes
 */
export function withRateLimit(
  handler: (request: NextRequest) => Promise<NextResponse>,
  limiterType: keyof typeof rateLimiters = "api"
) {
  return async (request: NextRequest): Promise<NextResponse> => {
    const rateLimitResult = await applyRateLimit(request, limiterType);
    
    if (rateLimitResult) {
      return rateLimitResult;
    }

    return handler(request);
  };
}

/**
 * Rate limit for a server action: true when the call may go ahead.
 *
 * A server action is a public POST endpoint that neither the proxy nor the
 * /api limiters ever see. Keyed by the signed-in user when there is one —
 * many customers on Egyptian mobile networks share one carrier IP, and an
 * IP key would make them use up each other's allowance — else by IP.
 * Fails open like applyRateLimit: Redis being down must not stop orders.
 */
export async function limitAction(
  limiterType: keyof typeof rateLimiters,
  userId?: string | null,
): Promise<boolean> {
  return limitKey(limiterType, userId ? `user:${userId}` : `ip:${getClientIp(await headers())}`);
}

/**
 * The same check for a key the caller chooses: an email address, or one
 * shared key for a limit on everybody together. Fails open like the rest.
 */
export async function limitKey(limiterType: keyof typeof rateLimiters, key: string): Promise<boolean> {
  if (!rest) return true;
  try {
    const { success } = await rateLimiters[limiterType].limit(key);
    return success;
  } catch (error) {
    console.error("Rate limiting error:", error);
    return true;
  }
}

/**
 * Get client IP address from request headers
 * Handles various proxy headers
 */
function getClientIp(headers: Headers): string {
  const forwardedFor = headers.get("x-forwarded-for");
  const realIp = headers.get("x-real-ip");
  const cfConnectingIp = headers.get("cf-connecting-ip");

  // On Vercel the edge overwrites these with the real client IP; a
  // client-sent cf-connecting-ip would otherwise let anyone pick a fresh
  // rate-limit bucket per request.
  if (process.env.VERCEL) {
    const vercelIp = headers.get("x-vercel-forwarded-for") ?? realIp ?? forwardedFor;
    if (vercelIp) return vercelIp.split(",")[0].trim();
  }

  if (cfConnectingIp) {
    return cfConnectingIp;
  }
  
  if (forwardedFor) {
    return forwardedFor.split(",")[0].trim();
  }
  
  if (realIp) {
    return realIp;
  }
  
  return "127.0.0.1";
}

/**
 * Check rate limit without applying it
 * Useful for displaying rate limit info to users
 */
export async function checkRateLimit(
  identifier: string,
  limiterType: keyof typeof rateLimiters = "api"
): Promise<{
  allowed: boolean;
  limit: number;
  remaining: number;
  reset: number;
}> {
  const limiter = rateLimiters[limiterType];
  
  try {
    const { success, limit, reset, remaining } = await limiter.limit(identifier);
    
    return {
      allowed: success,
      limit,
      remaining,
      reset,
    };
  } catch (error) {
    console.error("Rate limit check error:", error);
    return {
      allowed: true,
      limit: 0,
      remaining: 0,
      reset: 0,
    };
  }
}
