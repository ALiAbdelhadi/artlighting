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

export async function POST(request: NextRequest) {
  if (SENDS_MAIL.test(request.nextUrl.pathname)) {
    const limited = await applyRateLimit(request, "authEmail");
    if (limited) return limited;
  }
  return handlers.POST(request);
}
