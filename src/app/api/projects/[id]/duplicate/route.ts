import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { jsonOrNull } from '@/lib/prisma-json';
import {
  getSessionUser,
  unauthorized,
  forbidden,
  canWrite,
  getProjectForUser,
} from '@/lib/auth';

// POST /api/projects/[id]/duplicate - تكرار مشروع موجود
// session + write role + ownership enforced server-side (R2-3)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser(req);
    if (!user) return unauthorized();
    if (!canWrite(user)) return forbidden(user.role);

    const { id } = await params;
    const access = await getProjectForUser(id, user);
    if (!access.ok) return access.response;
    const original = access.project;

    const body = await req.json().catch(() => ({}));
    const newName =
      body && typeof body === 'object' && typeof (body as Record<string, unknown>).name === 'string'
        ? ((body as Record<string, unknown>).name as string)
        : `${original.name as string} (نسخة)`;

    const duplicate = await db.project.create({
      data: {
        name: newName,
        description: original.description as string | null,
        status: 'draft',
        mainCurrency: original.mainCurrency as string,
        displayCurrency: original.displayCurrency as string,
        exchangeRates: jsonOrNull(original.exchangeRates),
        language: original.language as string,
        establishment: jsonOrNull(original.establishment),
        socialStudy: jsonOrNull(original.socialStudy),
        environmentalStudy: jsonOrNull(original.environmentalStudy),
        legalStudy: jsonOrNull(original.legalStudy),
        marketStudy: jsonOrNull(original.marketStudy),
        technicalStudy: jsonOrNull(original.technicalStudy),
        financialStudy: jsonOrNull(original.financialStudy),
        economicStudy: jsonOrNull(original.economicStudy),
        swotAnalysis: jsonOrNull(original.swotAnalysis),
        porterAnalysis: jsonOrNull(original.porterAnalysis),
        riskRegister: jsonOrNull(original.riskRegister),
        projectPhases: jsonOrNull(original.projectPhases),
        kpiData: jsonOrNull(original.kpiData),
        customFields: jsonOrNull(original.customFields),
        resources: jsonOrNull(original.resources),
        // the copy belongs to the user who duplicated it
        ownerId: user.id,
      },
    });
    return NextResponse.json({ project: duplicate }, { status: 201 });
  } catch (error) {
    console.error('POST /api/projects/[id]/duplicate error:', error);
    return NextResponse.json({ error: 'Failed to duplicate project' }, { status: 500 });
  }
}
