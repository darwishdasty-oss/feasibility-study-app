import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser, unauthorized, forbidden, canWrite, canReadAll } from '@/lib/auth';
import { validateBackupPayload, STUDY_SCHEMA_VERSION } from '@/lib/study-schema';
import { jsonOrNull } from '@/lib/prisma-json';

// POST /api/backup/import - استيراد نسخة احتياطية (session + write role required)
// Hardening (R2-3 / R2-8 / R2-10):
//   * the payload is validated deterministically before any write;
//   * "replace" mode deletes only the projects the caller may delete
//     (own projects; admin = all) -- an unauthenticated wipe is impossible;
//   * imported projects are owned by the importing account;
//   * in merge mode a non-admin can only update projects they already own;
//     a colliding id owned by someone else is imported under a fresh id.

function isValidDate(v: unknown): boolean {
  return typeof v === 'string' && !Number.isNaN(new Date(v).getTime());
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return unauthorized();
    if (!canWrite(user)) return forbidden(user.role);

    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const mode = (formData.get('mode') as string) || 'merge'; // merge | replace

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    if (mode !== 'merge' && mode !== 'replace') {
      return NextResponse.json({ error: 'mode must be "merge" or "replace"' }, { status: 400 });
    }

    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON file' }, { status: 400 });
    }

    const check = validateBackupPayload(parsed);
    if (!check.ok) {
      return NextResponse.json(
        { error: 'Invalid backup format', details: check.errors },
        { status: 400 }
      );
    }
    const backup = check.value as {
      projects: Record<string, unknown>[];
      settings?: unknown;
    };

    let imported = 0;
    let skipped = 0;

    if (mode === 'replace') {
      // scoped deletion: never delete projects the caller does not own
      const delWhere = canReadAll(user) ? undefined : { ownerId: user.id };
      await db.project.deleteMany({ where: delWhere });
    }

    for (const p of backup.projects) {
      try {
        const createdAt = isValidDate(p.createdAt) ? new Date(p.createdAt as string) : new Date();
        const payload = {
          name: p.name as string,
          description: (p.description as string | null) ?? null,
          status: (p.status as string) ?? 'draft',
          mainCurrency: (p.mainCurrency as string) ?? 'YER',
          displayCurrency: (p.displayCurrency as string) ?? 'YER',
          exchangeRates: jsonOrNull(p.exchangeRates),
          language: (p.language as string) ?? 'ar',
          schemaVersion: (p.schemaVersion as number) ?? STUDY_SCHEMA_VERSION,
          establishment: jsonOrNull(p.establishment),
          socialStudy: jsonOrNull(p.socialStudy),
          environmentalStudy: jsonOrNull(p.environmentalStudy),
          legalStudy: jsonOrNull(p.legalStudy),
          marketStudy: jsonOrNull(p.marketStudy),
          technicalStudy: jsonOrNull(p.technicalStudy),
          financialStudy: jsonOrNull(p.financialStudy),
          economicStudy: jsonOrNull(p.economicStudy),
          swotAnalysis: jsonOrNull(p.swotAnalysis),
          porterAnalysis: jsonOrNull(p.porterAnalysis),
          riskRegister: jsonOrNull(p.riskRegister),
          projectPhases: jsonOrNull(p.projectPhases),
          kpiData: jsonOrNull(p.kpiData),
          customFields: jsonOrNull(p.customFields),
          resources: jsonOrNull(p.resources),
          createdAt,
          updatedAt: new Date(),
          // ownership: imported projects belong to the importer
          ownerId: user.id,
        };

        const requestedId = typeof p.id === 'string' ? p.id : null;
        if (requestedId && mode === 'merge') {
          const existing = await db.project.findUnique({ where: { id: requestedId } });
          if (existing && (canReadAll(user) || existing.ownerId === user.id)) {
            await db.project.update({ where: { id: requestedId }, data: payload as never });
            imported++;
            continue;
          }
          // colliding id owned by somebody else (or stale): import under a fresh id
          await db.project.create({ data: payload as never });
          imported++;
          continue;
        }

        await db.project.create({
          data: (requestedId && mode === 'replace' ? { ...payload, id: requestedId } : payload) as never,
        });
        imported++;
      } catch (e) {
        console.error('Failed to import project:', e);
        skipped++;
      }
    }

    try {
      await db.activityLog.create({
        data: {
          userId: user.id,
          userName: user.name ?? user.email,
          action: 'import',
          entity: 'project',
          details: `Backup import (${mode}): ${imported} imported, ${skipped} skipped`,
        },
      });
    } catch {
      // best effort
    }

    return NextResponse.json({
      success: true,
      imported,
      skipped,
      total: backup.projects.length,
    });
  } catch (error) {
    console.error('POST /backup/import:', error);
    return NextResponse.json({ error: 'Failed to import backup' }, { status: 500 });
  }
}
