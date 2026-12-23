import { Prisma } from '@prisma/client';

/**
 * Convert a validated JSON section value (object | null) into the input
 * representation Prisma expects for a nullable Json column: passing raw
 * `null` is rejected by the generated types -- JsonNull must be used so
 * the column stores SQL NULL rather than the JSON literal `null`.
 */
export function jsonOrNull(
  v: unknown
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return v === null || v === undefined ? Prisma.JsonNull : (v as Prisma.InputJsonValue);
}
