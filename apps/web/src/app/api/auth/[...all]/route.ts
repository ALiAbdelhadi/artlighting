import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { applyRateLimit } from "@/middleware/ratelimit";
import { toNextJsHandler } from "better-auth/next-js";

const handlers = toNextJsHandler(auth);

export const GET = handlers.GET;

/**
 * The endpoints that create an account or send a mail. Anyone can call them
 * without a session, so they get a far stricter limit per IP than the rest
 * of /api/auth. What changing IPs still gets through is capped where the
 * mail is sent (lib/auth-email.ts).
 */
const SENDS_MAIL = /\/(sign-up\/email|request-password-reset|forget-password|send-verification-email)\/?$/;

/**
 * Sign-in, where a password is guessed. Better Auth's own limiter still
 * runs, but it counts in the memory of one instance, so on serverless each
 * instance gave an attacker a fresh allowance. This one is shared (Upstash),
 * per IP; without Upstash it allows everything and Better Auth's is what is
 * left, as before.
 */
const SIGNS_IN = /\/sign-in\/[^/]+\/?$/;

export async function POST(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const limiter = SENDS_MAIL.test(path) ? "authEmail" : SIGNS_IN.test(path) ? "auth" : null;
  if (limiter) {
    const limited = await applyRateLimit(request, limiter);
    if (limited) return limited;
  }
  return handlers.POST(request);
}
