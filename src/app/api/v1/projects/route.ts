import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  getSessionUser,
  unauthorized,
  forbidden,
  canWrite,
  canReadAll,
} from '@/lib/auth';
import { validateProjectPayload } from '@/lib/study-schema';
import { jsonOrNull } from '@/lib/prisma-json';

// REST API للمطورين: GET /api/v1/projects?key=... أو x-api-key أو Bearer
// Hardening (R2-3): the key must be a REAL issued session token stored in the
// Session table -- any non-empty string is rejected with 401. Listing is
// scoped server-side: admins see every project, others only their own.
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json(
        { error: 'API key required: pass a valid session token via x-api-key header, Bearer token, or ?key= parameter (issue one via POST /api/auth/login)' },
        { status: 401 }
      );
    }

    const projects = await db.project.findMany({
      where: canReadAll(user) ? {} : { ownerId: user.id },
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        mainCurrency: true,
        displayCurrency: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    return NextResponse.json({
      count: projects.length,
      projects,
    });
  } catch (error) {
    console.error('GET /api/v1/projects:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}

// إنشاء مشروع جديد عبر API (session + write role + payload validation)
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json(
        { error: 'API key required: pass a valid session token via x-api-key header or Bearer token' },
        { status: 401 }
      );
    }
    if (!canWrite(user)) return forbidden(user.role);

    const body = await req.json();
    const check = validateProjectPayload(body, { partial: false });
    if (!check.ok) {
      return NextResponse.json(
        { error: 'Invalid project payload', details: check.errors },
        { status: 400 }
      );
    }
    const v = check.value as Record<string, unknown>;

    const project = await db.project.create({
      data: {
        name: v.name as string,
        description: (v.description as string | null) ?? null,
        mainCurrency: (v.mainCurrency as string) ?? 'YER',
        displayCurrency: (v.displayCurrency as string) ?? 'YER',
        establishment: jsonOrNull(v.establishment),
        socialStudy: jsonOrNull(v.socialStudy),
        environmentalStudy: jsonOrNull(v.environmentalStudy),
        legalStudy: jsonOrNull(v.legalStudy),
        marketStudy: jsonOrNull(v.marketStudy),
        technicalStudy: jsonOrNull(v.technicalStudy),
        financialStudy: jsonOrNull(v.financialStudy),
        economicStudy: jsonOrNull(v.economicStudy),
        ownerId: user.id,
      },
    });

    await db.activityLog.create({
      data: {
        projectId: project.id,
        userId: user.id,
        userName: user.name ?? user.email,
        action: 'create',
        entity: 'project',
        details: `Created via API: ${project.name}`,
      },
    });

    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    console.error('POST /api/v1/projects:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
