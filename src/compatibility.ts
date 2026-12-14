import {
  compare,
  gt,
  major,
  prerelease,
  satisfies,
  valid,
  validRange,
} from "semver";
import type { ParsedInput } from "./model";
export interface Manifest {
  version: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  engines?: Record<string, string>;
  deprecated?: string;
}
export interface PackageMetadata {
  name: string;
  versions: Record<string, Manifest>;
  "dist-tags": Record<string, string>;
}
export interface Consumer {
  name: string;
  version: string | null;
  dependencyKey: string;
  range?: string;
  installedVersions: (string | null)[];
  local: boolean;
}
export interface Constraint {
  field: string;
  range: string;
}
export interface Release {
  version: string;
  constraints: Constraint[];
  majorUpgrade: boolean;
  engines?: Record<string, string>;
}
export type LookupState =
  "not-requested" | "skipped" | "loaded" | "failed" | "local";
export interface ConsumerResult {
  consumer: Consumer;
  status: "supported" | "blocked" | "unknown";
  constraints: Constraint[];
  source: "paste" | "registry" | "none";
  minimum?: Release;
  newest?: Release;
  note?: string;
  lookupError?: string;
  lookupState: LookupState;
}
// Group observed edges, never inferred paths. Distinct local ranges stay separate.
export function collectConsumers(
  parsed: ParsedInput,
  dependency: string,
): Consumer[] {
  const byId = new Map(parsed.occurrences.map((n) => [n.id, n]));
  const groups = new Map<string, Consumer>();
  for (const edge of parsed.edges) {
    const child = byId.get(edge.dependencyId)!,
      parent = byId.get(edge.consumerId)!;
    if (child.name !== dependency) continue;
    const local =
      parent.version === null ||
      !valid(parent.version) ||
      (parent.direction === "forward" && parent.parentId === null) ||
      (parent.direction === "reverse" &&
        [
          "dependencies",
          "devDependencies",
          "optionalDependencies",
          "peerDependencies",
        ].includes(parent.dependencyType ?? ""));
    const key = JSON.stringify([
      parent.name,
      parent.version,
      child.alias ?? dependency,
      edge.requires,
      local,
    ]);
    const row = groups.get(key) ?? {
      name: parent.name,
      version: parent.version,
      dependencyKey: child.alias ?? dependency,
      range: edge.requires,
      installedVersions: [],
      local,
    };
    if (!row.installedVersions.includes(child.version))
      row.installedVersions.push(child.version);
    groups.set(key, row);
  }
  return [...groups.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      (a.version ?? "").localeCompare(b.version ?? ""),
  );
}
function normalizeRange(spec: string, dependency: string): string | null {
  let range = spec;
  if (spec.startsWith("npm:")) {
    const target = spec.slice(4),
      at = target.lastIndexOf("@");
    if (at <= 0 || target.slice(0, at) !== dependency) return null;
    range = target.slice(at + 1);
  }
  return validRange(range) ? range : null;
}
export function evaluate(
  constraints: Constraint[],
  dependency: string,
  target: string,
): ConsumerResult["status"] {
  if (!valid(target) || !constraints.length) return "unknown";
  const checks = constraints.map((c) => {
    const range = normalizeRange(c.range, dependency);
    return range === null ? null : satisfies(target, range);
  });
  if (checks.includes(false)) return "blocked";
  return checks.includes(null) ? "unknown" : "supported";
}
function constraintsFor(
  manifest: Manifest,
  dependency: string,
  key: string,
): Constraint[] {
  const result: Constraint[] = [];
  function relevant(spec: string, candidateKey: string) {
    if (!spec.startsWith("npm:")) return candidateKey === dependency;
    const target = spec.slice(4),
      at = target.lastIndexOf("@");
    return at > 0 && target.slice(0, at) === dependency;
  }
  for (const candidateKey of new Set([dependency, key])) {
    const optional = manifest.optionalDependencies?.[candidateKey];
    const normal = optional ?? manifest.dependencies?.[candidateKey];
    if (typeof normal === "string" && relevant(normal, candidateKey))
      result.push({
        field: optional !== undefined ? "optionalDependencies" : "dependencies",
        range: normal,
      });
    const peer = manifest.peerDependencies?.[candidateKey];
    if (typeof peer === "string" && relevant(peer, candidateKey))
      result.push({ field: "peerDependencies", range: peer });
  }
  return result;
}
export function inspectConsumer(
  consumer: Consumer,
  dependency: string,
  target: string,
  metadata?: PackageMetadata,
  includePrereleases = false,
  lookupError?: string,
): ConsumerResult {
  const pasted =
    consumer.range === undefined
      ? []
      : [{ field: "pasted range", range: consumer.range }];
  const manifest = consumer.version
    ? metadata?.versions[consumer.version]
    : undefined;
  const constraints = pasted.length
    ? pasted
    : manifest
      ? constraintsFor(manifest, dependency, consumer.dependencyKey)
      : [];
  const status = evaluate(constraints, dependency, target);
  const result: ConsumerResult = {
    consumer,
    status,
    constraints,
    source: pasted.length ? "paste" : constraints.length ? "registry" : "none",
    lookupError,
    lookupState: consumer.local
      ? "local"
      : lookupError
        ? "failed"
        : metadata
          ? "loaded"
          : "not-requested",
  };
  if (consumer.local) {
    result.note =
      status === "supported"
        ? "Local project range allows this target."
        : "Local/workspace consumer: edit its dependency declaration; no public release recommendation.";
    return result;
  }
  if (!metadata || !consumer.version || !valid(consumer.version)) return result;
  const candidates = Object.entries(metadata.versions)
    .filter(
      ([version, m]) =>
        valid(version) &&
        gt(version, consumer.version!) &&
        (includePrereleases || prerelease(version) === null) &&
        !m.deprecated,
    )
    .sort(([a], [b]) => compare(a, b))
    .flatMap(([version, m]) => {
      const ranges = constraintsFor(m, dependency, consumer.dependencyKey);
      return evaluate(ranges, dependency, target) === "supported"
        ? [
            {
              version,
              constraints: ranges,
              majorUpgrade: major(version) > major(consumer.version!),
              engines: m.engines,
            },
          ]
        : [];
    });
  if (status !== "supported") result.minimum = candidates[0];
  result.newest = candidates.at(-1);
  result.note =
    status === "supported"
      ? "No parent upgrade needed for this declared range. Your lockfile may still need an update."
      : candidates.length
        ? "Candidate parent releases explicitly declare a range allowing this target."
        : "No newer non-deprecated supporting release found. Releases that remove this dependency are not counted as support.";
  return result;
}

export function resultPresentation(row: ConsumerResult): {
  label: string;
  explanation?: string;
  notChecked: boolean;
} {
  if (row.status === "supported")
    return { label: "Allows target", notChecked: false };
  if (row.status === "blocked")
    return { label: "Outside declared range", notChecked: false };
  if (row.constraints.length)
    return {
      label: "Unknown support",
      notChecked: false,
      explanation: "The supplied declaration is not a supported semver range.",
    };
  if (row.lookupState === "skipped" || row.lookupState === "not-requested")
    return {
      label: "Not checked",
      notChecked: true,
      explanation:
        row.lookupState === "skipped"
          ? "No range was included in the paste, and this consumer was not selected for npm lookup."
          : "No range was included in the paste. An npm lookup is needed to check this consumer.",
    };
  if (row.lookupState === "failed")
    return {
      label: "Lookup failed",
      notChecked: false,
      explanation:
        "The registry request failed, so support could not be determined.",
    };
  if (row.lookupState === "local")
    return {
      label: "Unknown support",
      notChecked: false,
      explanation:
        "No usable range was supplied for this local/workspace consumer.",
    };
  return {
    label: "Unknown support",
    notChecked: false,
    explanation: row.constraints.length
      ? "The supplied declaration is not a supported semver range."
      : "The published parent metadata has no matching declaration for this dependency, or the observed parent version is missing.",
  };
}
