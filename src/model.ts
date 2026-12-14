export type Format =
  "auto" | "bun" | "pnpm-reverse" | "pnpm-forward" | "pnpm-json";
export type Marker = "deduped" | "circular" | "truncated";
export interface Occurrence {
  id: number;
  name: string;
  version: string | null;
  alias?: string;
  parentId: number | null;
  direction: "forward" | "reverse";
  requires?: string;
  dependencyType?: string;
  markers: Marker[];
  source: { line?: number; jsonPath?: string };
  project?: string;
}
export interface Edge {
  consumerId: number;
  dependencyId: number;
  requires?: string;
  dependencyType?: string;
}
export interface Diagnostic {
  level: "warning" | "error";
  message: string;
  line?: number;
}
export interface ParsedInput {
  format: Exclude<Format, "auto">;
  occurrences: Occurrence[];
  edges: Edge[];
  diagnostics: Diagnostic[];
  partial: boolean;
}
export interface DependencyPath {
  nodes: Occurrence[];
  ranges: (string | undefined)[];
  markers: Marker[];
}
export interface PackageSummary {
  name: string;
  versions: (string | null)[];
  matchingVersions: (string | null)[];
  occurrences: Occurrence[];
  matching: Occurrence[];
}
