import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  getSessionUser,
  unauthorized,
  forbidden,
  canWrite,
  getProjectForUser,
} from '@/lib/auth';
import { validateProjectPayload } from '@/lib/study-schema';

type Params = { params: Promise<{ id: string }> };

// GET /api/projects/[id] - session required, ownership enforced server-side
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(req);
    if (!user) return unauthorized();

    const { id } = await params;
    const access = await getProjectForUser(id, user);
    if (!access.ok) return access.response;

    return NextResponse.json({ project: access.project });
  } catch (error) {
    console.error('GET /api/projects/[id] error:', error);
    return NextResponse.json({ error: 'Failed to fetch project' }, { status: 500 });
  }
}

// PUT /api/projects/[id] - session + write role + ownership; payload validated
export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(req);
    if (!user) return unauthorized();
    if (!canWrite(user)) return forbidden(user.role);

    const { id } = await params;
    const access = await getProjectForUser(id, user);
    if (!access.ok) return access.response;

    const body = await req.json();
    const check = validateProjectPayload(body, { partial: true });
    if (!check.ok) {
      return NextResponse.json(
        { error: 'Invalid project payload', details: check.errors },
        { status: 400 }
      );
    }
    const data = check.value as Record<string, unknown>;
    if (Object.keys(data).length === 0) {
      return NextResponse.json(
        { error: 'No recognized fields to update' },
        { status: 400 }
      );
    }

    const project = await db.project.update({ where: { id }, data });

    // سجل النشاط: حدّث المجالات التي تغيرت (مع هوية الفاعل)
    const changedFields = Object.keys(data);
    try {
      await db.activityLog.create({
        data: {
          projectId: id,
          userId: user.id,
          userName: user.name ?? user.email,
          action: 'update',
          entity: changedFields.length === 1 ? changedFields[0] : 'project',
          details: `Updated: ${changedFields.join(', ')}`,
        },
      });
    } catch {
      // activity log must never block the update
    }

    return NextResponse.json({ project });
  } catch (error) {
    console.error('PUT /api/projects/[id] error:', error);
    return NextResponse.json({ error: 'Failed to update project' }, { status: 500 });
  }
}

// DELETE /api/projects/[id] - session + write role + ownership
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(req);
    if (!user) return unauthorized();
    if (!canWrite(user)) return forbidden(user.role);

    const { id } = await params;
    const access = await getProjectForUser(id, user);
    if (!access.ok) return access.response;

    await db.project.delete({ where: { id } });
    try {
      await db.activityLog.create({
        data: {
          userId: user.id,
          userName: user.name ?? user.email,
          action: 'delete',
          entity: 'project',
          details: `Deleted project "${access.project.name}" (${id})`,
        },
      });
    } catch {
      // project row is gone; a general log entry is best-effort
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/projects/[id] error:', error);
    return NextResponse.json({ error: 'Failed to delete project' }, { status: 500 });
  }
}
