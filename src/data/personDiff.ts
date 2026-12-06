import type { Person } from "../types";

export const SYNCABLE_FIELDS = [
  "lastName",
  "firstName",
  "lastNameKana",
  "firstNameKana",
  "birthDate",
  "deathDate",
  "gender",
  "photoUrl",
  "photoTransform",
  "postalCode",
  "address",
  "phones",
  "emails",
  "socials",
  "memo",
  // Legacy fields are still synced so older imported persons keep their data
  // until the source updates to the new shape.
  "phone",
  "email",
  "sns",
] as const;

const norm = (v: unknown) => (v == null || v === "" ? undefined : v);

// Deep equality that's order-independent for plain object keys. Firestore
// returns map fields with keys re-ordered (often alphabetically), which
// breaks naive JSON.stringify comparisons.
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) =>
    deepEqual(
      (a as Record<string, unknown>)[k],
      (b as Record<string, unknown>)[k],
    ),
  );
}

/**
 * Compare a source person against an already-imported dest person.
 * Returns the list of field names that differ (after normalizing
 * undefined / empty-string and using key-order-independent deep equality).
 */
export function diffPersons(source: Person, dest: Person): string[] {
  const diffs: string[] = [];
  for (const f of SYNCABLE_FIELDS) {
    const sv = norm((source as unknown as Record<string, unknown>)[f]);
    const dv = norm((dest as unknown as Record<string, unknown>)[f]);
    if (typeof sv === "object" || typeof dv === "object") {
      if (!deepEqual(sv, dv)) diffs.push(f);
    } else if (sv !== dv) {
      diffs.push(f);
    }
  }
  return diffs;
}
