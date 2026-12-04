import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE, SESSION_DAYS, signToken, verifyToken } from "./session";

/**
 * Next.js cookie wrappers around the session tokens. The cookie is HttpOnly,
 * SameSite=Strict and scoped to /api/portfolio: never readable by page scripts.
 * (The runtime-neutral parts live in ./session, shared with the edge function.)
 */
export {
  clearFailedLogins,
  loginAllowed,
  passwordMatches,
  recordFailedLogin,
  SESSION_COOKIE,
  verifyToken,
} from "./session";

export async function isAuthenticated(): Promise<boolean> {
  return verifyToken((await cookies()).get(SESSION_COOKIE)?.value);
}

export async function startSession() {
  const exp = Date.now() + SESSION_DAYS * 86_400_000;
  (await cookies()).set(SESSION_COOKIE, await signToken(exp), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/portfolio",
    maxAge: SESSION_DAYS * 86_400,
  });
}

export async function endSession() {
  (await cookies()).delete({ name: SESSION_COOKIE, path: "/api/portfolio" });
}
