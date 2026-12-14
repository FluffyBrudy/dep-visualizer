import type {
  Diagnostic,
  Format,
  Marker,
  Occurrence,
  ParsedInput,
} from "./model";

const fields = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "unsavedDependencies",
  "peerDependencies",
] as const;
const packageName = /^(?:@[\w.~!-]+\/[\w.~!-]+|[\w.~!-]+)$/;
const MAX_NODES = 50000;
export function stripAnsi(input: string): string {
  return input
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n?/g, "\n");
}
function markers(text: string): Marker[] {
  const result: Marker[] = [];
  if (/deduped/i.test(text)) result.push("deduped");
  if (/circular/i.test(text)) result.push("circular");
  if (/deeper dependencies hidden|truncated|\.\.\.|…/i.test(text))
    result.push("truncated");
  return result;
}
function label(text: string): {
  name: string;
  version: string | null;
  alias?: string;
  requires?: string;
  dependencyType?: string;
  markers: Marker[];
} | null {
  const status = markers(text);
  const requires = text.match(/\(requires (.+?)\)/)?.[1];
  const dependencyType =
    text.match(/^(dev|peer|optional)\s+/)?.[1] ??
    text.match(
      /\((devDependencies|optionalDependencies|dependencies|peerDependencies)\)/,
    )?.[1];
  let clean = text
    .replace(/^(dev|peer|optional)\s+/, "")
    .replace(/\s+\(requires .+?\)/g, "")
    .replace(/\s+\([^)]*\)/g, "")
    .replace(
      /\s*(?:\*deduped|\*circular|\[deduped\]|\[circular\]|deduped|\.{3}|…)\s*$/i,
      "",
    )
    .trim();
  // Peer variants are annotations, not additional resolved versions.
  clean = clean.replace(/\s+\[[^\]]+\]$/, "");
  const parts = clean.split(/\s+/);
  let name = parts[0],
    version: string | null = null,
    alias: string | undefined;
  const at = name.lastIndexOf("@");
  if (at > 0) {
    version = name.slice(at + 1);
    name = name.slice(0, at);
  }
  if (!packageName.test(name)) return null;
  if (parts[1]?.startsWith("npm:")) {
    alias = name;
    const target = parts[1].slice(4),
      split = target.lastIndexOf("@");
    if (split > 0) {
      name = target.slice(0, split);
      version = target.slice(split + 1);
    } else return null;
  } else if (
    !version &&
    parts[1] &&
    /^(?:v?\d|workspace:|link:|file:|git|https?:)/.test(parts[1])
  )
    version = parts[1];
  else if (parts.length > 1 && !parts[1].startsWith("/")) return null;
  version = version?.replace(/\([^)]*\)/g, "") || null;
  return { name, version, alias, requires, dependencyType, markers: status };
}
function result(
  format: ParsedInput["format"],
  occurrences: Occurrence[],
  diagnostics: Diagnostic[],
): ParsedInput {
  const edges = occurrences.flatMap((node) => {
    if (node.parentId === null) return [];
    return [
      {
        consumerId: node.direction === "forward" ? node.parentId : node.id,
        dependencyId: node.direction === "forward" ? node.id : node.parentId,
        requires: node.requires,
        dependencyType: node.dependencyType,
      },
    ];
  });
  if (!occurrences.length && !diagnostics.some((d) => d.level === "error"))
    diagnostics.push({
      level: "error",
      message:
        "No dependency packages found. Paste a complete Bun or pnpm why tree, or pnpm why --json output.",
    });
  const marked = occurrences.filter((n) => n.markers.length);
  if (marked.length)
    diagnostics.push({
      level: "warning",
      message: `${marked.length} branch marker(s): deduplicated, circular, or cut-off branches are preserved as shown, without guessing missing paths.`,
    });
  return {
    format,
    occurrences,
    edges,
    diagnostics,
    partial: diagnostics.length > 0,
  };
}
function parseJson(text: string): ParsedInput {
  const nodes: Occurrence[] = [],
    diagnostics: Diagnostic[] = [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return result(
      "pnpm-json",
      [],
      [{ level: "error", message: `Invalid JSON: ${(e as Error).message}` }],
    );
  }
  const roots = Array.isArray(data) ? data : [data];
  const isRecord = (x: unknown): x is Record<string, unknown> =>
    !!x && typeof x === "object" && !Array.isArray(x);
  const string = (x: unknown) => (typeof x === "string" && x ? x : undefined);
  type Task = {
    value: unknown;
    key?: string;
    parentId: number | null;
    path: string;
    direction: "forward" | "reverse";
    type?: string;
    project?: string;
    depth: number;
  };
  const stack: Task[] = roots
    .map((value, i) => ({
      value,
      parentId: null,
      path: `$[${i}]`,
      direction:
        isRecord(value) && "dependents" in value
          ? ("reverse" as const)
          : ("forward" as const),
      depth: 0,
    }))
    .reverse();
  while (stack.length) {
    const task = stack.pop()!;
    if (nodes.length >= MAX_NODES || task.depth > 500) {
      diagnostics.push({
        level: "warning",
        message:
          "Input exceeds the 50,000 occurrence or 500-level limit; remaining branches were not parsed.",
      });
      break;
    }
    const v = task.value;
    if (!isRecord(v)) {
      diagnostics.push({
        level: "warning",
        message: `Expected a package object at ${task.path}.`,
      });
      continue;
    }
    if ("error" in v) {
      diagnostics.push({
        level: "error",
        message: `This is a pnpm error response, not dependency output (${task.path}).`,
      });
      continue;
    }
    const hasDeps = fields.some((f) => f in v),
      hasDependents = "dependents" in v;
    const name =
      string(v.name) ??
      string(v.from) ??
      task.key ??
      (hasDeps ? string(v.path)?.split(/[\/]/).pop() : undefined);
    if (
      !name ||
      !packageName.test(name) ||
      (task.parentId === null && !hasDeps && !hasDependents)
    ) {
      diagnostics.push({
        level: "warning",
        message: `Unrecognized pnpm package structure at ${task.path}.`,
      });
      continue;
    }
    const id = nodes.length;
    const node: Occurrence = {
      id,
      name,
      version: string(v.version)?.replace(/\([^)]*\)/g, "") || null,
      alias: task.key && task.key !== name ? task.key : undefined,
      parentId: task.parentId,
      direction: task.direction,
      source: { jsonPath: task.path },
      requires: string(v.requires),
      dependencyType: string(v.depField) ?? task.type,
      markers: [],
      project:
        task.project ?? (task.direction === "forward" ? name : undefined),
    };
    if (v.deduped) node.markers.push("deduped");
    if (v.circular) node.markers.push("circular");
    nodes.push(node);
    if (hasDependents) {
      if (!Array.isArray(v.dependents))
        diagnostics.push({
          level: "warning",
          message: `Expected a dependents array at ${task.path}.`,
        });
      else
        for (let i = v.dependents.length - 1; i >= 0; i--)
          stack.push({
            value: v.dependents[i],
            parentId: id,
            path: `${task.path}.dependents[${i}]`,
            direction: "reverse",
            depth: task.depth + 1,
          });
    }
    if (hasDependents && hasDeps)
      diagnostics.push({
        level: "warning",
        message: `Mixed forward/reverse children at ${task.path}; inspect the supplied JSON.`,
      });
    for (const field of [...fields].reverse()) {
      if (!(field in v)) continue;
      const children = v[field];
      if (!isRecord(children)) {
        diagnostics.push({
          level: "warning",
          message: `Expected a dependency map at ${task.path}.${field}.`,
        });
        continue;
      }
      for (const [key, value] of Object.entries(children).reverse())
        stack.push({
          value,
          key,
          parentId: id,
          path: `${task.path}.${field}.${key}`,
          direction: "forward",
          type: field,
          project: node.project,
          depth: task.depth + 1,
        });
    }
  }
  return result("pnpm-json", nodes, diagnostics);
}
export function parseInput(
  raw: string,
  requested: Format = "auto",
): ParsedInput {
  const text = stripAnsi(raw).trim();
  if (text.length > 10_000_000)
    return result(
      "bun",
      [],
      [
        {
          level: "error",
          message:
            "Input is larger than 10 MB. Paste a smaller, focused why query.",
        },
      ],
    );
  if (
    requested === "pnpm-json" ||
    (requested === "auto" && /^[\[{]/.test(text) && !/^\[\d.*?ms\]/.test(text))
  )
    return parseJson(text);
  const lines = text.split("\n");
  const legacy = lines.some((l) =>
    /^\s*(?:devDependencies|dependencies|optionalDependencies|peerDependencies):\s*$/.test(
      l,
    ),
  );
  const pnpmReverse = lines.some((line) =>
    /^\s*Found \d+ versions?(?:, \d+ instances)? of \S+\s*$/.test(line),
  );
  const format =
    requested === "auto"
      ? legacy
        ? "pnpm-forward"
        : pnpmReverse
          ? "pnpm-reverse"
          : "bun"
      : requested;
  const direction = format === "pnpm-forward" ? "forward" : "reverse";
  const nodes: Occurrence[] = [],
    diagnostics: Diagnostic[] = [];
  if (
    requested === "auto" &&
    !legacy &&
    !pnpmReverse &&
    !/\(requires |bun why/.test(text)
  )
    diagnostics.push({
      level: "warning",
      message:
        "Assuming a reverse tree (Bun / current pnpm). If this is older pnpm output, choose “pnpm · legacy forward”.",
    });
  let stack: { indent: number; id: number }[] = [],
    projectId: number | null = null,
    section: string | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index],
      trimmed = line.trim();
    if (!trimmed || /^[│|\s]+$/.test(line)) continue;
    if (
      /^(?:Legend:|[•]|\[.*?ms\]|bun why\b|pnpm (?:-r )?why\b|\$ |Found \d|\d+ packages?\b|Done in\b)/.test(
        trimmed,
      )
    )
      continue;
    if (/^(?:production only|optional only|dev only)/.test(trimmed)) continue;
    const sectionMatch = trimmed.match(
      /^(dependencies|devDependencies|optionalDependencies|peerDependencies):$/,
    );
    if (sectionMatch) {
      section = sectionMatch[1];
      stack = projectId === null ? [] : [{ indent: -1, id: projectId }];
      continue;
    }
    const branch = line.match(/[├└][─━]+┬?\s*|[+`\\]\-+\s*/);
    const indent = branch ? branch.index! + 1 : line.search(/\S/);
    const body = branch
      ? line.slice(branch.index! + branch[0].length).trim()
      : trimmed;
    const markerOnly =
      /^(?:\*?(?:deduped|circular)|\[(?:deduped|circular)\]|\(deeper dependencies hidden\)|\.{3}|…)$/i.test(
        body,
      );
    if (markerOnly) {
      const parent = stack.at(-1);
      if (parent) nodes[parent.id].markers.push(...markers(body));
      else
        diagnostics.push({
          level: "warning",
          line: index + 1,
          message: "Branch marker has no parent.",
        });
      continue;
    }
    const parsed = label(body);
    if (!parsed) {
      diagnostics.push({
        level: "warning",
        line: index + 1,
        message: `Unrecognized line: ${trimmed.slice(0, 120)}`,
      });
      // Do not attach later branches through an unparsed intermediate node.
      if (branch) {
        stack = [];
        projectId = null;
        section = undefined;
      }
      continue;
    }
    if (nodes.length >= MAX_NODES) {
      diagnostics.push({
        level: "warning",
        message:
          "Input exceeds 50,000 occurrences; remaining lines were not parsed.",
      });
      break;
    }
    if (
      !branch &&
      indent === 0 &&
      !(direction === "forward" && section && !/\s\//.test(body))
    ) {
      stack = [];
      if (direction === "forward") {
        projectId = nodes.length;
        section = undefined;
      }
    }
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    let parentId = stack.at(-1)?.id ?? null;
    if (
      direction === "forward" &&
      section &&
      parentId === null &&
      projectId !== null
    )
      parentId = projectId;
    const node: Occurrence = {
      ...parsed,
      id: nodes.length,
      parentId,
      direction,
      source: { line: index + 1 },
      project:
        direction === "forward" && projectId !== null
          ? (nodes[projectId]?.name ?? parsed.name)
          : undefined,
    };
    if (!node.dependencyType && direction === "forward")
      node.dependencyType = section;
    if (branch && parentId === null)
      diagnostics.push({
        level: "warning",
        line: index + 1,
        message: "Orphan branch: its root is missing from the pasted output.",
      });
    nodes.push(node);
    stack.push({ indent, id: node.id });
  }
  return result(format as ParsedInput["format"], nodes, diagnostics);
}
