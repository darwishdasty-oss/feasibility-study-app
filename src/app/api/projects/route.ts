import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  getSessionUser,
  unauthorized,
  forbidden,
  canWrite,
  canReadAll,
} from '@/lib/auth';
import { jsonOrNull } from '@/lib/prisma-json';
import {
  validateProjectPayload,
  STUDY_SCHEMA_VERSION,
} from '@/lib/study-schema';

// GET /api/projects - list projects (session required; admin sees all, others own only)
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return unauthorized();

    const projects = await db.project.findMany({
      where: canReadAll(user) ? {} : { ownerId: user.id },
      orderBy: { updatedAt: 'desc' },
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
    });
    return NextResponse.json({ projects });
  } catch (error) {
    console.error('GET /api/projects error:', error);
    return NextResponse.json({ error: 'Failed to fetch projects' }, { status: 500 });
  }
}

// POST /api/projects - create new project (session + write role required)
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return unauthorized();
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
        status: (v.status as string) ?? 'draft',
        mainCurrency: (v.mainCurrency as string) ?? 'YER',
        displayCurrency: (v.displayCurrency as string) ?? 'YER',
        language: (v.language as string) ?? 'ar',
        schemaVersion: (v.schemaVersion as number) ?? STUDY_SCHEMA_VERSION,
        establishment: jsonOrNull(v.establishment),
        socialStudy: jsonOrNull(v.socialStudy),
        environmentalStudy: jsonOrNull(v.environmentalStudy),
        legalStudy: jsonOrNull(v.legalStudy),
        marketStudy: jsonOrNull(v.marketStudy),
        technicalStudy: jsonOrNull(v.technicalStudy),
        financialStudy: jsonOrNull(v.financialStudy),
        economicStudy: jsonOrNull(v.economicStudy),
        // ownership: enforced server-side (R2-3)
        ownerId: user.id,
      },
    });

    try {
      await db.activityLog.create({
        data: {
          projectId: project.id,
          userId: user.id,
          userName: user.name ?? user.email,
          action: 'create',
          entity: 'project',
          details: `Created project "${project.name}"`,
        },
      });
    } catch {
      // activity log must never block the create
    }

    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    console.error('POST /api/projects error:', error);
    return NextResponse.json({ error: 'Failed to create project' }, { status: 500 });
  }
}
