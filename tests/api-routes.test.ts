// ============================================================
// API route tests (resubmission release v1.1.1)
// Covers reviewer 2 points 3 (auth/ownership/roles), 8 (payload
// schema validation) and 10 (tests beyond the financial engines):
//   * project CRUD requires a really-issued session token
//     ("any non-empty string" is rejected -- the audited defect);
//   * ownership is enforced server-side on every project route;
//   * roles are enforced at the route level (viewer is read-only);
//   * unknown / mistyped payload fields are rejected deterministically;
//   * malformed backup imports are rejected deterministically;
//   * a backup export re-imports to identical values (round trip).
// Run: DATABASE_URL=file:<tmp> bun test tests/api-routes.test.ts
// ============================================================

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { execSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { NextRequest } from 'next/server';

const dir = mkdtempSync(join(tmpdir(), 'feas-api-test-'));
const dbPath = join(dir, 'test.db');
process.env.DATABASE_URL = `file:${dbPath}`;
process.env.NODE_ENV = 'production';

// push the schema into the fresh database before the app modules load
execSync('bunx prisma db push --skip-generate', {
  cwd: join(import.meta.dir, '..'),
  env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
  stdio: 'pipe',
});

const { db } = await import('@/lib/db');
const { GET: projectsGET, POST: projectsPOST } = await import('@/app/api/projects/route');
const { GET: projectGET, PUT: projectPUT, DELETE: projectDELETE } = await import(
  '@/app/api/projects/[id]/route'
);
const { POST: duplicatePOST } = await import('@/app/api/projects/[id]/duplicate/route');
const { POST: importPOST } = await import('@/app/api/projects/import/route');
const { GET: backupExportGET } = await import('@/app/api/backup/export/route');
const { POST: backupImportPOST } = await import('@/app/api/backup/import/route');
const { POST: registerPOST } = await import('@/app/api/auth/register/route');
const { POST: loginPOST } = await import('@/app/api/auth/login/route');
const { GET: v1ProjectsGET } = await import('@/app/api/v1/projects/route');

function req(url: string, opts: { method?: string; body?: unknown; token?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers['authorization'] = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  return new NextRequest(`http://localhost:3000${url}`, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

async function json(res: Response) {
  return res.json();
}

let adminToken = '';
let analystToken = '';
let viewerToken = '';
let analyst2Token = '';
let adminId = '';
let analystId = '';
let projectId = '';

describe('R2-3: authentication is required (the "any non-empty string" defect)', () => {
  test('unauthenticated GET /api/projects -> 401', async () => {
    const res = await projectsGET(req('/api/projects'));
    expect(res.status).toBe(401);
  });

  test('unauthenticated POST /api/projects -> 401', async () => {
    const res = await projectsPOST(req('/api/projects', { method: 'POST', body: { name: 'X' } }));
    expect(res.status).toBe(401);
  });

  test('unauthenticated GET /api/projects/[id] -> 401', async () => {
    const res = await projectGET(req('/api/projects/whatever'), {
      params: Promise.resolve({ id: 'whatever' }),
    });
    expect(res.status).toBe(401);
  });

  test('unauthenticated DELETE /api/projects/[id] -> 401', async () => {
    const res = await projectDELETE(req('/api/projects/whatever', { method: 'DELETE' }), {
      params: Promise.resolve({ id: 'whatever' }),
    });
    expect(res.status).toBe(401);
  });

  test('unauthenticated backup export -> 401', async () => {
    const res = await backupExportGET(req('/api/backup/export'));
    expect(res.status).toBe(401);
  });

  test('bootstrap registration (first account) becomes admin', async () => {
    const res = await registerPOST(
      req('/api/auth/register', {
        method: 'POST',
        body: { email: 'owner@local.test', password: 'secret123', name: 'Local Owner' },
      })
    );
    expect(res.status).toBe(201);
    const data = await json(res);
    expect(data.user.role).toBe('admin');
    expect(typeof data.token).toBe('string');
    adminToken = data.token;
  });

  test('registration is CLOSED after bootstrap (anonymous -> 401)', async () => {
    const res = await registerPOST(
      req('/api/auth/register', {
        method: 'POST',
        body: { email: 'intruder@local.test', password: 'secret123' },
      })
    );
    expect(res.status).toBe(401);
  });

  test('login issues a REAL token; a forged token is rejected', async () => {
    const res = await loginPOST(
      req('/api/auth/login', {
        method: 'POST',
        body: { email: 'owner@local.test', password: 'secret123' },
      })
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    adminToken = data.token;
    const me = await db.user.findUnique({ where: { email: 'owner@local.test' } });
    adminId = me!.id;

    // forged key: the exact defect reviewer 2 audited
    const forged = await projectsGET(req('/api/projects?key=totally-made-up-key'));
    expect(forged.status).toBe(401);
  });

  test('wrong password -> 401', async () => {
    const res = await loginPOST(
      req('/api/auth/login', { method: 'POST', body: { email: 'owner@local.test', password: 'wrong' } })
    );
    expect(res.status).toBe(401);
  });
});

describe('R2-3: roles are enforced at the route level', () => {
  test('admin registers analyst and viewer accounts', async () => {
    const r1 = await registerPOST(
      req('/api/auth/register', {
        method: 'POST',
        body: { email: 'analyst@local.test', password: 'secret123', role: 'analyst' },
        token: adminToken,
      })
    );
    expect(r1.status).toBe(201);
    const d1 = await json(r1);
    analystToken = d1.token;
    analystId = (await db.user.findUnique({ where: { email: 'analyst@local.test' } }))!.id;

    const r2 = await registerPOST(
      req('/api/auth/register', {
        method: 'POST',
        body: { email: 'viewer@local.test', password: 'secret123', role: 'viewer' },
        token: adminToken,
      })
    );
    expect(r2.status).toBe(201);
    viewerToken = (await json(r2)).token;

    const r3 = await registerPOST(
      req('/api/auth/register', {
        method: 'POST',
        body: { email: 'analyst2@local.test', password: 'secret123', role: 'analyst' },
        token: adminToken,
      })
    );
    expect(r3.status).toBe(201);
    analyst2Token = (await json(r3)).token;

    // non-admin cannot register
    const r4 = await registerPOST(
      req('/api/auth/register', {
        method: 'POST',
        body: { email: 'x@local.test', password: 'secret123' },
        token: analystToken,
      })
    );
    expect(r4.status).toBe(403);
  });

  test('viewer cannot create projects (403)', async () => {
    const res = await projectsPOST(
      req('/api/projects', { method: 'POST', body: { name: 'viewer project' }, token: viewerToken })
    );
    expect(res.status).toBe(403);
  });

  test('viewer cannot update projects (403)', async () => {
    const created = await projectsPOST(
      req('/api/projects', { method: 'POST', body: { name: 'P1' }, token: analystToken })
    );
    expect(created.status).toBe(201);
    projectId = (await json(created)).project.id;

    const res = await projectPUT(
      req(`/api/projects/${projectId}`, { method: 'PUT', body: { description: 'nope' }, token: viewerToken }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(res.status).toBe(403);
  });
});

describe('R2-3: ownership is enforced server-side', () => {
  test('create sets ownerId; list is scoped to the owner', async () => {
    const p = await db.project.findUnique({ where: { id: projectId } });
    expect(p!.ownerId).toBe(analystId);

    const list1 = await projectsGET(req('/api/projects', { token: analystToken }));
    const l1 = await json(list1);
    expect(l1.projects.every((x: { id: string }) => x.id === projectId)).toBe(true);

    const list2 = await projectsGET(req('/api/projects', { token: adminToken }));
    const l2 = await json(list2);
    expect(l2.projects.some((x: { id: string }) => x.id === projectId)).toBe(true);
  });

  test("another analyst cannot read, update, delete or duplicate someone else's project", async () => {
    const g = await projectGET(req(`/api/projects/${projectId}`, { token: analyst2Token }), {
      params: Promise.resolve({ id: projectId }),
    });
    expect(g.status).toBe(403);

    const u = await projectPUT(
      req(`/api/projects/${projectId}`, { method: 'PUT', body: { name: 'hijacked' }, token: analyst2Token }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(u.status).toBe(403);

    const d = await projectDELETE(
      req(`/api/projects/${projectId}`, { method: 'DELETE', token: analyst2Token }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(d.status).toBe(403);

    const dup = await duplicatePOST(
      req(`/api/projects/${projectId}/duplicate`, { method: 'POST', body: {}, token: analyst2Token }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(dup.status).toBe(403);
  });

  test('admin can read the project; analyst can read and update own', async () => {
    const g = await projectGET(req(`/api/projects/${projectId}`, { token: adminToken }), {
      params: Promise.resolve({ id: projectId }),
    });
    expect(g.status).toBe(200);

    const u = await projectPUT(
      req(`/api/projects/${projectId}`, { method: 'PUT', body: { description: 'own update' }, token: analystToken }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(u.status).toBe(200);
  });

  test('duplicate belongs to the duplicating user', async () => {
    const dup = await duplicatePOST(
      req(`/api/projects/${projectId}/duplicate`, { method: 'POST', body: {}, token: analystToken }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(dup.status).toBe(201);
    const dupId = (await json(dup)).project.id;
    const row = await db.project.findUnique({ where: { id: dupId } });
    expect(row!.ownerId).toBe(analystId);
  });
});

describe('R2-3: the developer REST API (v1) verifies real issued keys', () => {
  test('any non-empty key string is rejected with 401', async () => {
    const res = await v1ProjectsGET(req('/api/v1/projects?key=hello-world'));
    expect(res.status).toBe(401);
    const res2 = await v1ProjectsGET(
      req('/api/v1/projects', { headers: undefined }) // no token
    );
    expect(res2.status).toBe(401);
  });

  test('a real token lists projects (scoped)', async () => {
    const viaQuery = await v1ProjectsGET(req(`/api/v1/projects?key=${analystToken}`));
    expect(viaQuery.status).toBe(200);
    const data = await json(viaQuery);
    expect(data.count).toBeGreaterThanOrEqual(2); // P1 + duplicate

    const viaBearer = await v1ProjectsGET(req('/api/v1/projects', { token: analystToken }));
    expect(viaBearer.status).toBe(200);
  });
});

describe('R2-8: payload schema validation at the API boundary', () => {
  test('unknown field is rejected with a deterministic message', async () => {
    const res = await projectPUT(
      req(`/api/projects/${projectId}`, { method: 'PUT', body: { notAField: 1 }, token: analystToken }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(res.status).toBe(400);
    const data = await json(res);
    expect(data.details.some((x: string) => x.includes('notAField'))).toBe(true);
  });

  test('mistyped study section is rejected', async () => {
    const res = await projectPUT(
      req(`/api/projects/${projectId}`, { method: 'PUT', body: { financialStudy: 42 }, token: analystToken }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(res.status).toBe(400);
    const data = await json(res);
    expect(data.details.join(' ')).toContain('financialStudy');
  });

  test('newer schemaVersion is rejected instead of silently reinterpreted', async () => {
    const res = await projectPUT(
      req(`/api/projects/${projectId}`, { method: 'PUT', body: { schemaVersion: 99 }, token: analystToken }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(res.status).toBe(400);
    const data = await json(res);
    expect(data.details.join(' ')).toContain('schemaVersion');
  });

  test('invalid status enum is rejected', async () => {
    const res = await projectPUT(
      req(`/api/projects/${projectId}`, { method: 'PUT', body: { status: 'archived-weird' }, token: analystToken }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(res.status).toBe(400);
  });

  test('missing name on create is rejected', async () => {
    const res = await projectsPOST(req('/api/projects', { method: 'POST', body: { description: 'x' }, token: analystToken }));
    expect(res.status).toBe(400);
  });

  test('empty recognised update is rejected', async () => {
    const res = await projectPUT(
      req(`/api/projects/${projectId}`, { method: 'PUT', body: {}, token: analystToken }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(res.status).toBe(400);
  });
});

describe('R2-10: data-import and export round-trip', () => {
  test('malformed backup (projects missing) -> 400 deterministic', async () => {
    const form = new FormData();
    form.append('file', new File([JSON.stringify({ hello: 1 })], 'b.json', { type: 'application/json' }));
    const r = new NextRequest('http://localhost:3000/api/backup/import', { method: 'POST', body: form });
    // attach token manually (headers on NextRequest with FormData body)
    r.headers.set('authorization', `Bearer ${analystToken}`);
    const res = await backupImportPOST(r);
    expect(res.status).toBe(400);
    const data = await json(res);
    expect(data.error).toContain('Invalid backup format');
  });

  test('backup project without a name -> 400', async () => {
    const form = new FormData();
    form.append(
      'file',
      new File([JSON.stringify({ projects: [{ description: 'no name here' }] })], 'b.json', { type: 'application/json' })
    );
    const r = new NextRequest('http://localhost:3000/api/backup/import', { method: 'POST', body: form });
    r.headers.set('authorization', `Bearer ${analystToken}`);
    const res = await backupImportPOST(r);
    expect(res.status).toBe(400);
    const data = await json(res);
    expect(data.details.join(' ')).toContain('name');
  });

  test('full round trip: export -> wipe (own scope) -> import -> identical values', async () => {
    // enrich the analyst project with distinctive study content
    const fin = {
      initialInvestment: 320000000,
      discountRate: 12,
      yearsData: [
        { year: 1, revenue: 120000000, costs: 90000000 },
        { year: 2, revenue: 165000000, costs: 95000000 },
      ],
    };
    const put = await projectPUT(
      req(`/api/projects/${projectId}`, { method: 'PUT', body: { financialStudy: fin }, token: analystToken }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(put.status).toBe(200);

    // export (analyst: own projects only)
    const ex = await backupExportGET(req('/api/backup/export', { token: analystToken }));
    expect(ex.status).toBe(200);
    const backupText = await ex.text();
    const backup = JSON.parse(backupText);
    expect(backup.projectsCount).toBe(2); // P1 + duplicate

    // wipe own scope, re-import
    const form = new FormData();
    form.append('file', new File([backupText], 'backup.json', { type: 'application/json' }));
    form.append('mode', 'replace');
    const r = new NextRequest('http://localhost:3000/api/backup/import', { method: 'POST', body: form });
    r.headers.set('authorization', `Bearer ${analystToken}`);
    const res = await backupImportPOST(r);
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.imported).toBe(2);

    // fetch the re-imported project and compare values exactly
    const g = await projectGET(req(`/api/projects/${projectId}`, { token: analystToken }), {
      params: Promise.resolve({ id: projectId }),
    });
    expect(g.status).toBe(200);
    const { project } = await json(g);
    expect(project.financialStudy).toEqual(fin);

    // ownership survived: the re-imported projects belong to the importer
    const row = await db.project.findUnique({ where: { id: projectId } });
    expect(row!.ownerId).toBe(analystId);
    expect(row!.schemaVersion).toBe(1);
  });

  test('a non-admin "replace" import never touches other users\' projects', async () => {
    // admin still owns nothing else; create an admin project
    const created = await projectsPOST(
      req('/api/projects', { method: 'POST', body: { name: 'admin-only' }, token: adminToken })
    );
    const adminProjectId = (await json(created)).project.id;

    const form = new FormData();
    form.append('file', new File([JSON.stringify({ projects: [{ name: 'imported' }] })], 'b.json', { type: 'application/json' }));
    form.append('mode', 'replace');
    const r = new NextRequest('http://localhost:3000/api/backup/import', { method: 'POST', body: form });
    r.headers.set('authorization', `Bearer ${analystToken}`);
    const res = await backupImportPOST(r);
    expect(res.status).toBe(200);

    // admin's project survived the analyst's replace-mode import
    const still = await db.project.findUnique({ where: { id: adminProjectId } });
    expect(still).not.toBeNull();
  });
});

afterAll(async () => {
  await db.$disconnect();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // best effort
  }
});
