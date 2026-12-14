import { describe, expect, test } from "bun:test";
import { parseInput, stripAnsi } from "../src/parser";
import { createAnalysis, sortVersions } from "../src/analysis";
import { samples } from "../src/samples";
import { collectConsumers } from "../src/compatibility";
import { pnpmBranching } from "./fixtures/pnpm-branching";

describe("Bun reverse trees", () => {
  test("versions, ranges, and direct versus transitive filters", () => {
    const parsed = parseInput(samples.bun.text);
    const a = createAnalysis(parsed);
    const core = a.summaries("@acme/core")[0];
    expect(core.versions).toEqual(["3.4.0", "3.2.1", "2.9.0"]);
    expect(a.summaries("@acme/core", "studio-app")[0].matchingVersions).toEqual(
      ["3.4.0"],
    );
    expect(a.summaries("@acme/core", "studio-app", true)).toEqual([]);
    expect(
      a.summaries("@ACME/CORE", "@ACME/CLIENT", true)[0].matchingVersions,
    ).toEqual(["3.4.0"]);
    expect(a.summaries("", "", false, true).map((n) => n.name)).toEqual([
      "@acme/core",
      "@acme/storage",
    ]);
    const paths = a.paths(core.occurrences[0]).paths;
    expect(paths.some((p) => p.ranges.includes("^3.3.0"))).toBe(true);
    expect(parsed.partial).toBe(true);
  });
  test("does not invent connections when name and version repeat", () => {
    const p = parseInput(
      `target@1.0.0\n  └─ shared@2.0.0 (requires ^1)\n     └─ app-a@1.0.0\ntarget@3.0.0\n  └─ shared@2.0.0 (requires ^3)\n     └─ app-b@1.0.0`,
    );
    const a = createAnalysis(p);
    expect(a.summaries("target", "app-b")[0].matchingVersions).toEqual([
      "3.0.0",
    ]);
    expect(
      a
        .paths(a.summaries("target")[0].occurrences[0])
        .paths[0].nodes.map((n) => n.name),
    ).toEqual(["target", "shared", "app-a"]);
  });
  test("terminal noise, scoped packages, workspace roots, types, markers", () => {
    const p = parseInput(
      "\x1b[32m@scope/core@1.2.0\x1b[0m\r\n  ├─ dev app@workspace:apps/web (requires workspace:*)\r\n  │  └─ (deeper dependencies hidden)\r\n  └─ optional root (requires ^1)\r\n     └─ *circular",
    );
    expect(p.occurrences).toHaveLength(3);
    expect(p.occurrences[1].version).toBe("workspace:apps/web");
    expect(p.edges[0]).toMatchObject({
      consumerId: 1,
      dependencyId: 0,
      requires: "workspace:*",
      dependencyType: "dev",
    });
    expect(p.occurrences[1].markers).toContain("truncated");
    expect(p.occurrences[2].version).toBeNull();
    expect(p.occurrences[2].markers).toContain("circular");
    expect(stripAnsi("\x1b]0;Title\x07foo")).toBe("foo");
  });
});
describe("pnpm formats", () => {
  test("legacy sections and branch direction", () => {
    const p = parseInput(samples.pnpm.text);
    expect(p.format).toBe("pnpm-forward");
    expect(p.diagnostics).toEqual([]);
    const a = createAnalysis(p);
    expect(a.summaries("@acme/core")[0].versions).toEqual([
      "3.4.0",
      "3.2.1",
      "2.9.0",
    ]);
    expect(
      a.summaries("@acme/core", "studio-app")[0].matchingVersions,
    ).toHaveLength(3);
    expect(a.summaries("@acme/core", "studio-app", true)).toHaveLength(0);
    const core = a.summaries("@acme/core", "@acme/storage", true)[0]
      .matching[0];
    expect(a.paths(core).paths[0].nodes.map((n) => n.name)).toEqual([
      "@acme/core",
      "@acme/storage",
      "@acme/client",
      "studio-app",
    ]);
    expect(
      p.occurrences.find((n) => n.name === "@acme/migration-tool")
        ?.dependencyType,
    ).toBe("devDependencies");
  });
  test("multiple projects and aliases in legacy trees", () => {
    const p = parseInput(
      `a@1.0.0 /projects/a\ndependencies:\ncore-alias npm:@scope/core@1.0.0\nb@1.0.0 /projects/b\ndependencies:\n@scope/core 2.0.0`,
    );
    const a = createAnalysis(p);
    expect(a.summaries("@scope/core", "b")[0].matchingVersions).toEqual([
      "2.0.0",
    ]);
    expect(a.summaries("core-alias")[0].name).toBe("@scope/core");
    expect(a.summaries("@scope/core", "a", true)[0].matchingVersions).toEqual([
      "1.0.0",
    ]);
  });
  test("current reverse text and explicit format override", () => {
    const text =
      "core@1.0.0\n└── app@2.0.0 (devDependencies)\n\nFound 1 version of core";
    const p = parseInput(text, "pnpm-reverse");
    expect(p.diagnostics).toEqual([]);
    expect(p.edges[0]).toMatchObject({
      consumerId: 1,
      dependencyId: 0,
      dependencyType: "devDependencies",
    });
    expect(parseInput(text).format).toBe("pnpm-reverse");
    expect(parseInput(text).diagnostics).toEqual([]);
    expect(
      parseInput("core@1.0.0\n└── app@2.0.0").diagnostics[0].message,
    ).toContain("Assuming a reverse tree");
    expect(
      parseInput("app@1.0.0\n└── core 2.0.0", "pnpm-forward").edges[0],
    ).toMatchObject({ consumerId: 0, dependencyId: 1 });
  });
  test("legacy JSON maps, multiple projects, from/alias and unknown ranges", () => {
    const p = parseInput(
      JSON.stringify([
        {
          name: "a",
          version: "1.0.0",
          dependencies: {
            client: {
              from: "client",
              version: "2.0.0",
              dependencies: {
                alias: { from: "@scope/core", version: "1.0.0" },
              },
            },
          },
        },
        {
          name: "b",
          version: "1.0.0",
          devDependencies: {
            "@scope/core": {
              from: "@scope/core",
              version: "2.0.0",
              deduped: true,
            },
          },
        },
      ]),
    );
    const a = createAnalysis(p);
    expect(a.summaries("@scope/core", "a")[0].matchingVersions).toEqual([
      "1.0.0",
    ]);
    expect(a.summaries("@scope/core", "b", true)[0].matchingVersions).toEqual([
      "2.0.0",
    ]);
    expect(a.summaries("alias")[0].name).toBe("@scope/core");
    expect(p.edges.every((e) => e.requires === undefined)).toBe(true);
  });
  test("current reverse JSON with requires and markers", () => {
    const p = parseInput(samples.json.text);
    expect(p.format).toBe("pnpm-json");
    const a = createAnalysis(p);
    expect(
      a.summaries("@acme/core", "dashboard-app")[0].matchingVersions,
    ).toEqual(["3.2.1"]);
    expect(
      a.summaries("@acme/core", "@acme/client", true)[0].matchingVersions,
    ).toEqual(["3.4.0"]);
    expect(
      a
        .paths(a.summaries("@acme/core")[0].occurrences[0])
        .paths.some((p) => p.ranges.includes("^3.3.0")),
    ).toBe(true);
  });
});
describe("diagnostics and limits", () => {
  test("empty, malformed, unknown JSON and orphan lines", () => {
    expect(parseInput("").diagnostics.some((d) => d.level === "error")).toBe(
      true,
    );
    expect(parseInput("{nope}").diagnostics[0].message).toContain(
      "Invalid JSON",
    );
    expect(
      parseInput('{"error":{"code":"ERR_TEST"}}').occurrences,
    ).toHaveLength(0);
    expect(parseInput('{"name":"hello"}').occurrences).toHaveLength(0);
    expect(
      parseInput("core@1.0.0\n!!! unsupported data").diagnostics.some(
        (d) => d.line === 2,
      ),
    ).toBe(true);
    expect(
      parseInput("  └─ core@1.0.0").diagnostics.some((d) =>
        d.message.includes("Orphan"),
      ),
    ).toBe(true);
    expect(
      parseInput(
        '[{"name":"core","version":"1.0.0","dependents":{}}]',
      ).diagnostics.some((d) => d.message.includes("array")),
    ).toBe(true);
  });
  test("repeated same version is not a duplicate; missing versions are unknown", () => {
    const a = createAnalysis(
      parseInput("core@1.0.0\n  └─ app\ncore@1.0.0\n  └─ other"),
    );
    expect(a.summaries("", "", false, true)).toEqual([]);
    expect(a.summaries("app")[0].versions).toEqual([null]);
  });
  test("semantic order and non-semantic identifiers", () => {
    expect(
      sortVersions([
        "1.9.0",
        "1.10.0",
        "2.0.0-beta.1",
        "2.0.0",
        "workspace:*",
        null,
      ]),
    ).toEqual([
      "2.0.0",
      "2.0.0-beta.1",
      "1.10.0",
      "1.9.0",
      "workspace:*",
      null,
    ]);
  });
  test("large broad tree and bounded paths", () => {
    const p = parseInput(
      "core@1.0.0\n" +
        Array.from(
          { length: 5000 },
          (_, i) => `  ├─ consumer-${i}@1.0.0 (requires ^1)`,
        ).join("\n"),
    );
    const a = createAnalysis(p);
    expect(p.occurrences).toHaveLength(5001);
    expect(a.summaries("core", "consumer-4999")[0].matchingVersions).toEqual([
      "1.0.0",
    ]);
    expect(a.paths(p.occurrences[0]).paths).toHaveLength(150);
    expect(a.paths(p.occurrences[0]).limited).toBe(true);
  });
});

describe("additional input regressions", () => {
  test("pnpm peer contexts do not create extra versions", () => {
    const parsed = parseInput(
      "app@1.0.0 /projects/app\ndependencies:\ncore 2.0.0(peer@1.0.0)\nother 3.0.0\n└── core 2.0.0(peer@2.0.0)",
    );
    const a = createAnalysis(parsed);
    expect(a.summaries("core")[0].versions).toEqual(["2.0.0"]);
    expect(a.summaries("core", "", false, true)).toEqual([]);
  });
  test("JSON cycles and deduped leaves preserve the supplied boundary", () => {
    const parsed = parseInput(
      JSON.stringify([
        {
          name: "core",
          version: "1.0.0",
          dependents: [
            {
              name: "client",
              version: "2.0.0",
              dependents: [{ name: "core", version: "1.0.0", circular: true }],
            },
          ],
        },
      ]),
    );
    const a = createAnalysis(parsed);
    expect(a.paths(parsed.occurrences[0]).paths[0].markers).toContain(
      "circular",
    );
    expect(a.paths(parsed.occurrences[0]).paths[0].nodes).toHaveLength(3);
  });
  test("matching paths beyond initial display limit are still found", () => {
    const parsed = parseInput(
      "core@1.0.0\n" +
        Array.from(
          { length: 1000 },
          (_, i) => `  ├─ app-${i}@1.0.0 (requires ^1)`,
        ).join("\n"),
    );
    const a = createAnalysis(parsed);
    expect(a.paths(parsed.occurrences[0], 150, "app-0").paths).toHaveLength(1);
    expect(
      a.paths(parsed.occurrences[0], 150, "app-0").paths[0].nodes[1].name,
    ).toBe("app-0");
  });
  test("unknown version is not a second resolved version", () => {
    const a = createAnalysis(
      parseInput("core@1.0.0\n  └─ app\ncore\n  └─ another"),
    );
    expect(a.summaries("core")[0].versions).toEqual(["1.0.0", null]);
    expect(a.summaries("core", "", false, true)).toEqual([]);
  });
  test("export is serializable with occurrence context and diagnostics", () => {
    const parsed = parseInput(samples.bun.text);
    const exported = JSON.parse(
      JSON.stringify({
        schemaVersion: 1,
        scope: "Supplied output only",
        ...parsed,
      }),
    );
    expect(exported.schemaVersion).toBe(1);
    expect(exported.occurrences[0].source.line).toBe(1);
    expect(exported.edges[0].requires).toBe("^3.4.0");
    expect(exported.diagnostics.length).toBeGreaterThan(0);
  });
});

test("unrecognized intermediate nodes do not create invented edges", () => {
  const p = parseInput(
    "core@1.0.0\n  └─ ??? malformed parent\n     └─ app@1.0.0 (requires ^1)",
  );
  expect(p.diagnostics.some((d) => d.line === 2)).toBe(true);
  expect(createAnalysis(p).summaries("core", "app")).toEqual([]);
});

describe("pnpm branching connector regression", () => {
  test("keeps both immediate consumers and both workspace paths", () => {
    const parsed = parseInput(pnpmBranching);
    const a = createAnalysis(parsed);
    expect(parsed.format).toBe("pnpm-reverse");
    expect(parsed.diagnostics).toEqual([]);
    expect([...a.packages.keys()].sort()).toEqual([
      "@workspace/source",
      "dompurify",
      "jspdf",
      "posthog-js",
    ]);
    expect(parsed.edges).toHaveLength(4);
    expect(
      parsed.edges
        .filter((e) => e.dependencyId === 0)
        .map((e) => parsed.occurrences[e.consumerId].name),
    ).toEqual(["jspdf", "posthog-js"]);
    expect(
      a
        .paths(parsed.occurrences[0])
        .paths.map((p) => p.nodes.map((n) => n.name).reverse())
        .sort(),
    ).toEqual([
      ["@workspace/source", "jspdf", "dompurify"],
      ["@workspace/source", "posthog-js", "dompurify"],
    ]);
    expect(
      parsed.occurrences
        .filter((n) => n.name === "@workspace/source")
        .map((n) => n.dependencyType),
    ).toEqual(["dependencies", "dependencies"]);
    expect(
      collectConsumers(parsed, "dompurify").map((c) => [c.name, c.version]),
    ).toEqual([
      ["jspdf", "4.2.1"],
      ["posthog-js", "1.413.3"],
    ]);
    expect(a.summaries("dompurify", "jspdf", true)[0].matchingVersions).toEqual(
      ["3.4.13"],
    );
    expect(
      a.summaries("dompurify", "posthog-js", true)[0].matchingVersions,
    ).toEqual(["3.4.13"]);
    expect(a.summaries("dompurify", "@workspace/source", true)).toEqual([]);
    expect(
      a.summaries("dompurify", "@workspace/source")[0].matchingVersions,
    ).toEqual(["3.4.13"]);
  });
  test("ANSI colors, CRLF, deeper nesting and mixed connectors preserve ancestry", () => {
    const parsed = parseInput(
      "\x1b[32mcore@1.0.0\x1b[0m\r\n├─┬ client@2.0.0\r\n│ ├── app@1.0.0 (dependencies)\r\n│ └─┬ bridge@1.0.0\r\n│   └─ workspace-root@0.0.0 (devDependencies)\r\n└── other@3.0.0\r\n\r\nFound 1 version of core",
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(
      createAnalysis(parsed)
        .paths(parsed.occurrences[0])
        .paths.map((p) => p.nodes.map((n) => n.name).join(" > "))
        .sort(),
    ).toEqual([
      "core > client > app",
      "core > client > bridge > workspace-root",
      "core > other",
    ]);
    expect(
      parsed.occurrences.find((n) => n.name === "workspace-root")
        ?.dependencyType,
    ).toBe("devDependencies");
  });
  test("explicit legacy forward and reverse overrides keep their directions", () => {
    const text = "app@1.0.0\n└─┬ client@2.0.0\n  └── core@1.0.0";
    expect(
      parseInput(text, "pnpm-forward").edges.map((e) => [
        e.consumerId,
        e.dependencyId,
      ]),
    ).toEqual([
      [0, 1],
      [1, 2],
    ]);
    expect(
      parseInput(text, "pnpm-reverse").edges.map((e) => [
        e.consumerId,
        e.dependencyId,
      ]),
    ).toEqual([
      [1, 0],
      [2, 1],
    ]);
    const plural = parseInput(
      "core@1.0.0\n└─┬ app@2.0.0\n  └── workspace-root@0.0.0\nFound 2 versions, 3 instances of core",
    );
    expect(plural.format).toBe("pnpm-reverse");
    expect(plural.diagnostics).toEqual([]);
  });
  test("malformed branching parent still cannot create an invented edge", () => {
    const parsed = parseInput(
      "core@1.0.0\n└─┬ ??? broken parent\n  └── app@1.0.0\nFound 1 version of core",
    );
    expect(parsed.diagnostics.some((d) => d.line === 2)).toBe(true);
    expect(createAnalysis(parsed).summaries("core", "app")).toEqual([]);
    expect(parsed.edges).toEqual([]);
  });
});
