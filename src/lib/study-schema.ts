// Deterministic schema validation of the project payload at the API boundary.
// Resubmission hardening (SoftwareX SOFTX-D-26-01641R1, reviewer 2, point 8):
//   * only whitelisted fields are accepted -- unknown fields are rejected
//     with a deterministic error message before persistence;
//   * every field is type-checked (string / Json-object / enum ...);
//   * the payload carries an explicit schemaVersion that gates future
//     migrations: unknown/newer versions are rejected instead of being
//     silently reinterpreted.

export const STUDY_SCHEMA_VERSION = 1;

/** Prisma Project columns that may be set through the API (ownerId is managed server-side). */
export const PROJECT_WRITABLE_STRING_FIELDS = [
  'name',
  'description',
  'status',
  'mainCurrency',
  'displayCurrency',
  'language',
] as const;

export const PROJECT_JSON_FIELDS = [
  'establishment',
  'socialStudy',
  'environmentalStudy',
  'legalStudy',
  'marketStudy',
  'technicalStudy',
  'financialStudy',
  'economicStudy',
  'exchangeRates',
  'swotAnalysis',
  'porterAnalysis',
  'riskRegister',
  'projectPhases',
  'kpiData',
  'customFields',
  'resources',
] as const;

export const PROJECT_STATUS_VALUES = ['draft', 'in-progress', 'completed'];
export const PROJECT_LANGUAGE_VALUES = ['ar', 'en'];

export interface SchemaRejection {
  ok: false;
  errors: string[];
}
export interface SchemaAcceptance<T = Record<string, unknown>> {
  ok: true;
  value: T;
}
export type SchemaResult<T = Record<string, unknown>> =
  | SchemaAcceptance<T>
  | SchemaRejection;

function isPlainObject(v: unknown): boolean {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    !(v instanceof Date)
  );
}

/**
 * Validate a *partial* project payload (PUT) or a *full* creation payload (POST).
 * Unknown fields and mistyped values are rejected deterministically; JSON
 * study sections must be plain objects (or null) and may carry schemaVersion.
 */
export function validateProjectPayload(
  body: unknown,
  opts: { partial: boolean }
): SchemaResult {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['payload must be a JSON object'] };
  }
  const input = body as Record<string, unknown>;
  const errors: string[] = [];
  const value: Record<string, unknown> = {};

  // 1. unknown-field rejection (whitelist)
  const allowed = new Set<string>([
    ...PROJECT_WRITABLE_STRING_FIELDS,
    ...PROJECT_JSON_FIELDS,
    'schemaVersion',
  ]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) {
      errors.push(`unknown field "${key}" is not accepted`);
    }
  }
  if (errors.length) return { ok: false, errors };

  // 2. schemaVersion gate
  if ('schemaVersion' in input) {
    const sv = input.schemaVersion;
    if (!Number.isInteger(sv) || (sv as number) < 1) {
      errors.push('schemaVersion must be a positive integer');
    } else if ((sv as number) > STUDY_SCHEMA_VERSION) {
      errors.push(
        `payload schemaVersion ${sv} is newer than the supported version ${STUDY_SCHEMA_VERSION}; update the application before importing`
      );
    } else {
      value.schemaVersion = sv;
    }
  } else if (!opts.partial) {
    value.schemaVersion = STUDY_SCHEMA_VERSION;
  }

  // 3. scalar fields
  for (const f of PROJECT_WRITABLE_STRING_FIELDS) {
    if (!(f in input)) continue;
    const v = input[f];
    if (f === 'description') {
      if (v !== null && typeof v !== 'string') {
        errors.push(`"description" must be a string or null`);
        continue;
      }
    } else if (typeof v !== 'string' || (v as string).trim() === '') {
      errors.push(`"${f}" must be a non-empty string`);
      continue;
    }
    if (f === 'status' && !PROJECT_STATUS_VALUES.includes(v as string)) {
      errors.push(`"status" must be one of: ${PROJECT_STATUS_VALUES.join(', ')}`);
      continue;
    }
    if (f === 'language' && !PROJECT_LANGUAGE_VALUES.includes(v as string)) {
      errors.push(`"language" must be one of: ${PROJECT_LANGUAGE_VALUES.join(', ')}`);
      continue;
    }
    if (
      (f === 'mainCurrency' || f === 'displayCurrency') &&
      !/^[A-Z]{3}$/.test(v as string)
    ) {
      errors.push(`"${f}" must be a 3-letter ISO-4217 style code (e.g. YER)`);
      continue;
    }
    value[f] = v;
  }

  // 4. JSON study sections: plain object or null, no nested functions
  for (const f of PROJECT_JSON_FIELDS) {
    if (!(f in input)) continue;
    const v = input[f];
    if (v === null) {
      value[f] = null;
      continue;
    }
    if (!isPlainObject(v)) {
      errors.push(`"${f}" must be a JSON object or null, got ${Array.isArray(v) ? 'array' : typeof v}`);
      continue;
    }
    const bad = findNonSerializable(v as Record<string, unknown>, f);
    if (bad) {
      errors.push(bad);
      continue;
    }
    value[f] = v;
  }

  if (errors.length) return { ok: false, errors };

  // 5. full-create requirement
  if (!opts.partial && typeof value.name !== 'string') {
    return { ok: false, errors: ['"name" is required and must be a non-empty string'] };
  }
  return { ok: true, value };
}

function findNonSerializable(obj: Record<string, unknown>, path: string): string | null {
  for (const [k, v] of Object.entries(obj)) {
    const p = `${path}.${k}`;
    if (typeof v === 'function' || typeof v === 'undefined' || typeof v === 'symbol' || typeof v === 'bigint') {
      return `"${p}" has a non-serializable value of type ${typeof v}`;
    }
    if (isPlainObject(v)) {
      const nested = findNonSerializable(v as Record<string, unknown>, p);
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Validate a backup-import payload: { projects: [...], settings? }.
 * Each project entry runs through the same whitelist + type checks.
 */
export function validateBackupPayload(body: unknown): SchemaResult {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['backup payload must be a JSON object'] };
  }
  const input = body as Record<string, unknown>;
  const errors: string[] = [];

  if (!Array.isArray(input.projects)) {
    return { ok: false, errors: ['"projects" must be an array of project objects'] };
  }
  for (let i = 0; i < input.projects.length; i++) {
    const raw = input.projects[i];
    if (!isPlainObject(raw)) {
      errors.push(`projects[${i}] must be a JSON object`);
      continue;
    }
    // backup rows legitimately carry persistence metadata the project
    // validator does not know about -- type-check them, then validate the rest
    const p = { ...(raw as Record<string, unknown>) };
    for (const meta of ['id', 'ownerId'] as const) {
      if (meta in p && p[meta] !== null && typeof p[meta] !== 'string') {
        errors.push(`projects[${i}]: "${meta}" must be a string or null`);
      }
      delete p[meta];
    }
    for (const meta of ['createdAt', 'updatedAt'] as const) {
      if (meta in p) {
        if (typeof p[meta] !== 'string' || Number.isNaN(new Date(p[meta] as string).getTime())) {
          errors.push(`projects[${i}]: "${meta}" must be an ISO date string`);
        }
        delete p[meta];
      }
    }
    const res = validateProjectPayload(p, { partial: false });
    if (!res.ok) {
      errors.push(`projects[${i}]: ${res.errors.join('; ')}`);
    }
  }
  if ('settings' in input && input.settings !== null && !isPlainObject(input.settings)) {
    errors.push('"settings" must be a JSON object or null');
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: input };
}
