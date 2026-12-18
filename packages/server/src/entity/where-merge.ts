/**
 * Combines two where clauses so that both must hold.
 *
 * Spreading would let a key in `extra` (e.g. a client-supplied filter) replace the
 * same key in `base` (e.g. a `rules.where()` condition), widening the result set.
 * Overlapping keys are therefore combined with AND.
 */
export function mergeWhere(
  base: Record<string, unknown> | null | undefined,
  extra: Record<string, unknown> | null | undefined,
): Record<string, unknown> | undefined {
  if (!base || Object.keys(base).length === 0) return extra ?? undefined;
  if (!extra || Object.keys(extra).length === 0) return base;
  const overlaps = Object.keys(extra).some((key) => key in base);
  return overlaps ? { AND: [base, extra] } : { ...base, ...extra };
}
