// MasterCatalog.pplc mapping layer.
//
// MasterCatalog.pplc is an OCalc catalog export (~489k lines). It is parsed
// and indexed SERVER-SIDE into `ocalc_catalog_items`; the frontend only ever
// asks the resolver for the handful of items a project references.
//
// The resolver is a pure function over a `CatalogLookup`, so it can run
// against the database, against an in-memory index in tests, or against a
// future catalog source without touching any calling code.

export interface CatalogItem {
  /** Catalog GUID — the stable mapping key whenever OCalc provides one. */
  guid?: string;
  /** Object kind as written in the catalog, e.g. `WoodPole`, `Insulator`, `Cable`. */
  kind: string;
  name?: string;
  description?: string;
  /** Full, untouched attribute map from the catalog entry. */
  attributes: Record<string, string>;
}

/** A reference found inside a PPLX project that should be resolved. */
export interface CatalogRef {
  /** Structural address of the owning node inside the PPLX document. */
  path: string;
  /** PPLX node tag (`WoodPole`, `Insulator`, `Span`, `Crossarm`, …). */
  tag: string;
  /** Catalog category we look the reference up in. */
  kind: CatalogKind;
  /** Attribute the reference came from (`Guid`, `Type`, `Species`, …). */
  attribute: string;
  guid?: string;
  name?: string;
  /**
   * Identifying specification, used when the catalog entry carries no name
   * (OCalc wood poles, for instance, are identified by class/length/species).
   */
  spec?: Record<string, string>;
}

export type CatalogKind =
  | "pole"
  | "insulator"
  | "cable"
  | "crossarm"
  | "anchor"
  | "guy"
  | "equipment"
  | "unknown";

export type CatalogResolutionStatus = "resolved" | "unresolved" | "ambiguous";

export interface CatalogResolution {
  ref: CatalogRef;
  status: CatalogResolutionStatus;
  /** Present when `status === "resolved"`. */
  item?: CatalogItem;
  /** How the match was made — useful in the UI and in warnings. */
  matchedBy?: "guid" | "name" | "spec";
  message?: string;
}

export interface CatalogLookup {
  byGuid(guid: string): Promise<CatalogItem | undefined> | CatalogItem | undefined;
  byName(kind: CatalogKind, name: string): Promise<CatalogItem[]> | CatalogItem[];
  /** Optional: match on an identifying attribute set (poles, crossarms, …). */
  bySpec?(kind: CatalogKind, spec: Record<string, string>): Promise<CatalogItem[]> | CatalogItem[];
}

/* ------------------------------------------------------------------ */
/* Reference extraction                                                */
/* ------------------------------------------------------------------ */

/** PPLX tag → catalog category. Unknown tags stay `unknown` and untouched. */
export function catalogKindForTag(tag: string): CatalogKind {
  if (/Pole$/.test(tag)) return "pole";
  if (tag === "Insulator") return "insulator";
  if (tag === "Span" || tag === "SpanBundle") return "cable";
  if (tag === "Crossarm") return "crossarm";
  if (tag === "Anchor") return "anchor";
  if (tag === "Guy" || tag === "GuyWire") return "guy";
  if (/Transformer|Riser|Streetlight|Arrester|Fuse|Regulator|Equipment|Capacitor|Switch/i.test(tag)) return "equipment";
  return "unknown";
}

/**
 * Attributes that identify a catalog item, ordered by preference. `Guid` is
 * the object's own identity in a project file, but OCalc reuses the catalog
 * GUID for library-sourced objects, so it is still the best first key.
 */
export const CATALOG_NAME_ATTRIBUTES = ["Description", "Type", "Species", "Material", "SpanType", "ArmMaterial"];

/**
 * Attributes that identify a catalog entry that carries no name. OCalc wood
 * poles, for example, are catalogued by class + length + species only.
 */
export const CATALOG_SPEC_ATTRIBUTES: Partial<Record<CatalogKind, string[]>> = {
  pole: ["Class", "LengthInInches", "Species", "Species Code"],
  crossarm: ["LengthInInches", "Material", "Species"],
  insulator: ["Type", "LengthInInches"],
  anchor: ["Type", "LengthInInches"],
  guy: ["Type"],
};

/**
 * Placement/instance attributes: MasterCatalog stores the same library part
 * once per folder it appears in, differing only in these fields. They say
 * nothing about the part itself, so they are ignored when deciding whether
 * several hits are really the same catalog entry.
 */
const INSTANCE_ATTRIBUTES = new Set([
  "Guid",
  "TreeNodeExpanded",
  "CoordinateX",
  "CoordinateZ",
  "CoordinateA",
  "DescriptionOverride",
  "Side",
  "Face",
  "Owner",
  "Count",
  "Offset",
  "VerticalOffset",
  "HorizontalOffset",
  "LateralOffset",
  "Tilt",
  "Pitch",
  "Crab",
  "JCPA",
  "JCPX",
  "JCPZ",
  "TargetID",
  "JumperID",
  "WorkingDataStore",
  "EndFitting",
  "Joint",
]);

function partSignature(item: CatalogItem): string {
  return JSON.stringify(
    Object.entries(item.attributes)
      .filter(([k]) => !INSTANCE_ATTRIBUTES.has(k))
      .map(([k, v]) => [k, String(v).trim()])
      .sort((a, b) => a[0]!.localeCompare(b[0]!)),
  );
}

/** Collapse catalog duplicates that describe the same physical part. */
export function dedupeCatalogItems(items: CatalogItem[]): CatalogItem[] {
  const seen = new Map<string, CatalogItem>();
  for (const it of items) {
    const sig = partSignature(it);
    if (!seen.has(sig)) seen.set(sig, it);
  }
  return [...seen.values()];
}

/* ------------------------------------------------------------------ */
/* Resolution                                                          */
/* ------------------------------------------------------------------ */

export async function resolveCatalogRefs(
  refs: CatalogRef[],
  lookup: CatalogLookup,
): Promise<CatalogResolution[]> {
  const out: CatalogResolution[] = [];
  for (const ref of refs) {
    if (ref.guid) {
      const hit = await lookup.byGuid(ref.guid);
      if (hit) {
        out.push({ ref, status: "resolved", item: hit, matchedBy: "guid" });
        continue;
      }
    }
    let handled = false;
    for (const attempt of ["name", "spec"] as const) {
      if (handled) break;
      let hits: CatalogItem[] = [];
      if (attempt === "name" && ref.name) hits = [...(await lookup.byName(ref.kind, ref.name))];
      else if (attempt === "spec" && ref.spec && Object.keys(ref.spec).length > 0 && lookup.bySpec)
        hits = [...(await lookup.bySpec(ref.kind, ref.spec))];
      if (hits.length === 0) continue;

      const unique = dedupeCatalogItems(hits);
      if (unique.length === 1) {
        out.push({
          ref,
          status: "resolved",
          item: unique[0]!,
          matchedBy: attempt,
          ...(hits.length > 1
            ? { message: `${hits.length} identical MasterCatalog copies collapsed to one entry` }
            : {}),
        });
      } else {
        const what = attempt === "name" ? `named "${ref.name}"` : `matching spec ${JSON.stringify(ref.spec)}`;
        out.push({
          ref,
          status: "ambiguous",
          message: `${unique.length} distinct catalog entries ${what} for kind ${ref.kind}; original PPLX data kept`,
        });
      }
      handled = true;
    }
    if (handled) continue;
    out.push({
      ref,
      status: "unresolved",
      message: `No MasterCatalog entry for ${ref.kind} ${ref.guid ?? ref.name ?? "(unnamed)"} — original PPLX data kept unchanged`,
    });
  }
  return out;
}

/** In-memory lookup, used by tests and by any offline catalog snapshot. */
export function createMemoryLookup(items: CatalogItem[]): CatalogLookup {
  const byGuid = new Map<string, CatalogItem>();
  const byName = new Map<string, CatalogItem[]>();
  for (const it of items) {
    if (it.guid) byGuid.set(it.guid.toLowerCase(), it);
    if (it.name) {
      const key = `${catalogKindForTag(it.kind)}::${it.name.toLowerCase()}`;
      const list = byName.get(key) ?? [];
      list.push(it);
      byName.set(key, list);
    }
  }
  return {
    byGuid: (guid) => byGuid.get(guid.toLowerCase()),
    byName: (kind, name) => byName.get(`${kind}::${name.toLowerCase()}`) ?? [],
    bySpec: (kind, spec) =>
      items.filter(
        (it) =>
          catalogKindForTag(it.kind) === kind &&
          Object.entries(spec).every(
            ([k, v]) => (it.attributes[k] ?? "").trim().toLowerCase() === v.trim().toLowerCase(),
          ),
      ),
  };
}
