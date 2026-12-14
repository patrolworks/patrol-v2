import type { Kind, Offer, Use } from "./manifest.ts";
import { majorOf } from "./manifest.ts";

export type OfferSource = { extension: string; offer: Offer };
/** The explicit choice: this extension implements this use (kind + local name). */
export type Selection = { kind: Kind; name: string; extension: string };

export type UseResult =
  | {
      use: { kind: Kind; name: string };
      status: "selected";
      selected: { extension: string; version: string }[];
    }
  | { use: { kind: Kind; name: string }; status: "absent" }
  | { use: { kind: Kind; name: string }; status: "refused"; code: string; reason: string };

export type Negotiation = { ok: boolean; uses: UseResult[] };

const keyOf = (kind: Kind, name: string): string => `${kind}/${name}`;

/**
 * The negotiation: explicit selection or a typed refusal. A single candidate is never selected automatically; an
 * optional use with no selection is absent even when candidates exist; a major mismatch names both versions.
 */
export function negotiate(input: {
  offers: readonly OfferSource[];
  uses: readonly Use[];
  selection: readonly Selection[];
}): Negotiation {
  const uses = input.uses;
  const results: UseResult[] = [];
  for (const use of uses) {
    const useKey = keyOf(use.kind, use.name);
    const candidates = input.offers.filter(
      (source) => source.offer.kind === use.kind && source.offer.name === use.name,
    );
    const chosen = input.selection.filter(
      (entry) => entry.kind === use.kind && entry.name === use.name,
    );
    const refuse = (code: string, reason: string): UseResult => ({
      use: { kind: use.kind, name: use.name },
      status: "refused",
      code,
      reason,
    });
    if (chosen.length === 0) {
      results.push(
        use.optional
          ? { use: { kind: use.kind, name: use.name }, status: "absent" }
          : refuse(
              "selection-required",
              `the ${useKey} use has candidates (${candidates.length}) and needs an explicit selection`,
            ),
      );
      continue;
    }
    if (use.cardinality === "one" && chosen.length > 1) {
      results.push(refuse("cardinality", `the ${useKey} use accepts exactly one selection`));
      continue;
    }
    const targets = new Set<string>();
    let refused: UseResult | null = null;
    for (const entry of chosen) {
      if (targets.has(entry.extension)) {
        refused = refuse("duplicate", `the ${useKey} use selects ${entry.extension} twice`);
        break;
      }
      targets.add(entry.extension);
      const candidate = candidates.find((source) => source.extension === entry.extension);
      if (candidate === undefined) {
        const offersOtherKind = input.offers.some((source) => source.extension === entry.extension);
        refused = refuse(
          offersOtherKind ? "kind-mismatch" : "unknown-selection",
          offersOtherKind
            ? `${entry.extension} does not offer ${useKey}`
            : `${entry.extension} is not a candidate for ${useKey}`,
        );
        break;
      }
      if (majorOf(candidate.offer.version) !== majorOf(use.version)) {
        refused = refuse(
          "major-mismatch",
          `${entry.extension} offers ${candidate.offer.version}, the ${useKey} use needs ${use.version}`,
        );
        break;
      }
    }
    if (refused !== null) {
      results.push(refused);
      continue;
    }
    results.push({
      use: { kind: use.kind, name: use.name },
      status: "selected",
      selected: chosen.map((entry) => ({
        extension: entry.extension,
        version:
          candidates.find((source) => source.extension === entry.extension)?.offer.version ?? "",
      })),
    });
  }
  return { ok: results.every((result) => result.status !== "refused"), uses: results };
}
