import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppError, systemQuery, withUser } from "./db";

/**
 * Passwordless email sign-in (magic link). Tokens and session ids are random 32-byte values;
 * only their SHA-256 hashes are stored, so a database leak does not expose live sessions.
 *
 * Delivery: in development (or with AUTH_DEV_LINKS=true) the link is logged and returned to the
 * browser so the app works without an email provider. In production `sendMagicLink` must be wired to an email service
 * (e.g. Resend/Postmark) — until then sign-in is refused rather than leaking the link.
 */

export const SESSION_COOKIE = "pw_session";
const TOKEN_TTL_MIN = 15;
const SESSION_TTL_DAYS = 30;

const sha256 = (v: string) => createHash("sha256").update(v).digest();
const newSecret = () => randomBytes(32).toString("base64url");

export interface CurrentUser {
  id: string;
  email: string;
  name: string | null;
}

export async function requestMagicLink(email: string, baseUrl: string): Promise<{ devLink?: string }> {
  const token = newSecret();
  await systemQuery(
    "INSERT INTO login_tokens (token_hash, email, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))",
    [sha256(token), email, TOKEN_TTL_MIN],
  );
  const link = `${baseUrl}/api/auth/verify?token=${encodeURIComponent(token)}`;
  // Showing the link in the browser is only allowed outside production, or with an explicit
  // opt-in for local production builds. Never set AUTH_DEV_LINKS on a deployed server.
  const devLinks = process.env.NODE_ENV !== "production" || process.env.AUTH_DEV_LINKS === "true";
  if (!devLinks) {
    await sendMagicLink(email, link);
    return {};
  }
  console.info(`[auth] magic link for ${email}: ${link}`);
  return { devLink: link };
}

async function sendMagicLink(_email: string, _link: string): Promise<void> {
  // Integration point for the transactional email provider.
  throw new AppError(503, "email_not_configured", "Email delivery is not configured on this server.");
}

/** Consumes a magic-link token, creating the user on first sign-in. Returns the session secret. */
export async function verifyMagicLink(token: string): Promise<string> {
  const { rows } = await systemQuery<{ email: string }>(
    `UPDATE login_tokens SET used_at = now()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
      RETURNING email`,
    [sha256(token)],
  );
  if (!rows[0]) throw new AppError(400, "invalid_token", "This sign-in link is invalid or has expired.");
  const email = rows[0].email;

  const user = await systemQuery<{ id: string }>(
    `INSERT INTO users (email) VALUES ($1)
       ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
     RETURNING id`,
    [email],
  );
  const userId = user.rows[0].id;
  await withUser(userId, (db) =>
    db.query("INSERT INTO profiles (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]),
  );

  const session = newSecret();
  await systemQuery(
    "INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))",
    [sha256(session), userId, SESSION_TTL_DAYS],
  );
  return session;
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_DAYS * 24 * 3600,
  };
}

export async function userFromSession(secret: string | undefined): Promise<CurrentUser | null> {
  if (!secret) return null;
  const { rows } = await systemQuery<CurrentUser>(
    `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id_hash = $1 AND s.expires_at > now()`,
    [sha256(secret)],
  );
  return rows[0] ?? null;
}

export async function destroySession(secret: string | undefined): Promise<void> {
  if (secret) await systemQuery("DELETE FROM sessions WHERE id_hash = $1", [sha256(secret)]);
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const jar = await cookies();
  return userFromSession(jar.get(SESSION_COOKIE)?.value);
}

/** For server components: the signed-in user, or a redirect to /login. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}
