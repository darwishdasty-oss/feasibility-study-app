import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { randomUUID } from 'crypto';
import { getSessionUser } from '@/lib/auth';

// POST /api/auth/register - تسجيل مستخدم جديد
// Route-level role enforcement (R2-3):
//   * bootstrap: while NO user exists, registration is open and the first
//     account becomes the admin (the documented single-user local owner);
//   * afterwards, only an authenticated admin may create further accounts,
//     and only an admin may create admin/viewer roles.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = body?.email;
    const password = body?.password;
    const name = body?.name;
    const requestedRole =
      typeof body?.role === 'string' ? body.role : undefined;

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password required' }, { status: 400 });
    }
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'A valid email address is required' }, { status: 400 });
    }
    if (typeof password !== 'string' || password.length < 6) {
      return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 });
    }

    const userCount = await db.user.count();

    if (userCount === 0) {
      // bootstrap: first account is the local admin owner
      if (requestedRole && requestedRole !== 'admin') {
        return NextResponse.json(
          { error: 'The first registered account must be the admin' },
          { status: 400 }
        );
      }
      return createUserAndSession({ email, password, name, role: 'admin' }, 201);
    }

    // users exist: only an authenticated admin may register further accounts
    const actor = await getSessionUser(req);
    if (!actor) {
      return NextResponse.json(
        { error: 'Registration is closed: only an authenticated admin can create accounts after the first-run bootstrap' },
        { status: 401 }
      );
    }
    if (actor.role !== 'admin') {
      return NextResponse.json(
        { error: 'Forbidden: only the admin can register new accounts' },
        { status: 403 }
      );
    }

    const role =
      requestedRole === 'admin' || requestedRole === 'viewer' ? requestedRole : 'analyst';

    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json({ error: 'Email already registered' }, { status: 409 });
    }

    return createUserAndSession({ email, password, name, role }, 201);
  } catch (error) {
    console.error('POST /auth/register:', error);
    return NextResponse.json({ error: 'Registration failed' }, { status: 500 });
  }
}

async function createUserAndSession(
  { email, password, name, role }: { email: string; password: string; name?: string; role: string },
  status: number
) {
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    return NextResponse.json({ error: 'Email already registered' }, { status: 409 });
  }

  const hashed = await bcrypt.hash(password, 10);
  const user = await db.user.create({
    data: { email, password: hashed, name: name || email.split('@')[0], role },
  });

  const token = randomUUID();
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30); // 30 يوم
  await db.session.create({
    data: { userId: user.id, token, expiresAt },
  });

  // cookie is best-effort: API/script clients consume the returned token
  // (Bearer / x-api-key / ?key=) even when no cookie can be set
  try {
    const cookieStore = await cookies();
    cookieStore.set('session_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      expires: expiresAt,
      path: '/',
    });
  } catch {
    // no request-scoped cookie store available
  }

  return NextResponse.json(
    { user: { id: user.id, email: user.email, name: user.name, role: user.role }, token },
    { status }
  );
}
