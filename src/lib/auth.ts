// Server-side authentication, ownership, and role enforcement.
// Resubmission hardening (SoftwareX SOFTX-D-26-01641R1, reviewer 2, point 3):
//   * a session token is accepted only if it was really issued by
//     /api/auth/login (present in the Session table and unexpired) --
//     "any non-empty string" is no longer accepted;
//   * every project data route verifies ownership server-side;
//   * roles (admin | analyst | viewer) are enforced at the route level:
//     viewer is read-only, analyst owns and manages own projects,
//     admin has full access.

import { db } from '@/lib/db';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  role: string; // admin | analyst | viewer
}

/** Extract the session token from (1) Authorization: Bearer, (2) x-session-token,
 *  (3) x-api-key, (4) ?key= query parameter, (5) cookie.
 *  Whatever the transport, the token value must exist in the Session table
 *  to be accepted -- "any non-empty string" is rejected (R2-3). */
async function extractToken(req?: Request): Promise<string | null> {
  if (req) {
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const t = authHeader.slice(7).trim();
      if (t) return t;
    }
    const headerToken = req.headers.get('x-session-token');
    if (headerToken && headerToken.trim()) return headerToken.trim();
    // developer API transports: the value must still be a REAL issued token
    const apiKeyHeader = req.headers.get('x-api-key');
    if (apiKeyHeader && apiKeyHeader.trim()) return apiKeyHeader.trim();
    try {
      const qp = new URL(req.url).searchParams.get('key');
      if (qp && qp.trim()) return qp.trim();
    } catch {
      // malformed URL -- ignore
    }
  }
  try {
    const cookieStore = await cookies();
    const t = cookieStore.get('session_token')?.value;
    if (t && t.trim()) return t.trim();
  } catch {
    // cookies() unavailable outside a request scope -- ignore
  }
  return null;
}

/**
 * Resolve the authenticated user from a really-issued, unexpired session.
 * Returns null for anonymous, expired, or forged (never-issued) tokens.
 */
export async function getSessionUser(req?: Request): Promise<AuthUser | null> {
  const token = await extractToken(req);
  if (!token) return null;

  const session = await db.session.findUnique({
    where: { token },
    include: { user: true },
  });
  if (!session) return null; // never issued -> reject (R2-3)
  if (session.expiresAt < new Date()) {
    await db.session
      .delete({ where: { id: session.id } })
      .catch(() => undefined);
    return null;
  }
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: session.user.role,
  };
}

/** Standard 401 answer for missing/invalid credentials. */
export function unauthorized(): NextResponse {
  return NextResponse.json(
    { error: 'Authentication required: provide a valid session cookie, Bearer token, or x-session-token header' },
    { status: 401 }
  );
}

/** Standard 403 answer for insufficient role. */
export function forbidden(role: string): NextResponse {
  return NextResponse.json(
    { error: `Forbidden: role "${role}" is not permitted to perform this action` },
    { status: 403 }
  );
}

/** viewer is read-only; analyst and admin may create/modify projects. */
export function canWrite(user: AuthUser): boolean {
  return user.role === 'admin' || user.role === 'analyst';
}

/** admin may access every project; others only their own. */
export function canReadAll(user: AuthUser): boolean {
  return user.role === 'admin';
}

export type ProjectAccess =
  | { ok: true; project: {
      id: string; ownerId: string | null; [k: string]: unknown } }
  | { ok: false; response: NextResponse };

/**
 * Load a project and enforce ownership server-side.
 * Admins may access every project; analysts/viewers only their own
 * (a project owned by nobody is treated as admin-domain legacy data).
 */
export async function getProjectForUser(
  id: string,
  user: AuthUser
): Promise<ProjectAccess> {
  const project = await db.project.findUnique({ where: { id } });
  if (!project) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Project not found' }, { status: 404 }),
    };
  }
  if (!canReadAll(user) && project.ownerId !== user.id) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Forbidden: you do not own this project' },
        { status: 403 }
      ),
    };
  }
  return { ok: true, project };
}
