import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser, unauthorized, canReadAll } from '@/lib/auth';
import { STUDY_SCHEMA_VERSION } from '@/lib/study-schema';

// GET /api/backup/export - تصدير نسخة احتياطية (session required)
// Admins export every project; other users export their own projects only.
// ownerId is intentionally NOT exported: the backup is a portable artefact,
// and on import the projects are owned by the importing account.
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) return unauthorized();

    const where = canReadAll(user) ? undefined : { ownerId: user.id };
    const projects = await db.project.findMany({ where });
    const settings = await db.setting.findUnique({ where: { id: 'singleton' } });

    const portable = projects.map((p) => {
      const { ownerId: _ownerId, ...rest } = p;
      return rest;
    });

    const backup = {
      version: '1.1.1',
      schemaVersion: STUDY_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      exportedBy: user.email,
      projectsCount: portable.length,
      projects: portable,
      settings: settings?.data ?? null,
    };

    const jsonStr = JSON.stringify(backup, null, 2);
    return new NextResponse(jsonStr, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="feasibility-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  } catch (error) {
    console.error('GET /backup/export:', error);
    return NextResponse.json({ error: 'Failed to export backup' }, { status: 500 });
  }
}
