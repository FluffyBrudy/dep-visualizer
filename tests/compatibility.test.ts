import { expect, test } from "bun:test";
import {
  collectConsumers,
  evaluate,
  inspectConsumer,
} from "../src/compatibility";
import type { Consumer, PackageMetadata } from "../src/compatibility";
import { parseInput } from "../src/parser";
const consumer: Consumer = {
  name: "parent",
  version: "1.0.0",
  dependencyKey: "core",
  installedVersions: ["2.0.0"],
  local: false,
};
const metadata: PackageMetadata = {
  name: "parent",
  "dist-tags": { latest: "3.0.0" },
  versions: {
    "0.9.0": { version: "0.9.0", dependencies: { core: "^3" } },
    "1.0.0": { version: "1.0.0", dependencies: { core: "^2" } },
    "1.1.0": {
      version: "1.1.0",
      dependencies: { core: "^3" },
      deprecated: "old",
    },
    "1.2.0": {
      version: "1.2.0",
      dependencies: { core: "^3" },
      engines: { node: ">=18" },
    },
    "1.10.0": { version: "1.10.0", dependencies: { core: "^3" } },
    "2.0.0": { version: "2.0.0", dependencies: { core: "^3" } },
    "3.0.0": { version: "3.0.0", dependencies: { different: "^1" } },
    "4.0.0-beta.1": { version: "4.0.0-beta.1", dependencies: { core: "^3" } },
  },
};
test("range support distinguishes compatible, blocked, unknown and prereleases", () => {
  expect(
    evaluate([{ field: "dependencies", range: "^2" }], "core", "2.3.0"),
  ).toBe("supported");
  expect(
    evaluate([{ field: "dependencies", range: "^2" }], "core", "3.0.0"),
  ).toBe("blocked");
  expect(
    evaluate([{ field: "dependencies", range: "latest" }], "core", "3.0.0"),
  ).toBe("unknown");
  expect(evaluate([], "core", "3.0.0")).toBe("unknown");
  expect(
    evaluate([{ field: "dependencies", range: "^3" }], "core", "3.1.0-beta.1"),
  ).toBe("blocked");
  expect(
    evaluate(
      [{ field: "dependencies", range: "^3.1.0-beta.1" }],
      "core",
      "3.1.0-beta.2",
    ),
  ).toBe("supported");
});
test("smallest and newest upgrades exclude downgrades, deprecated and removed dependencies", () => {
  const r = inspectConsumer(consumer, "core", "3.2.0", metadata);
  expect(r.status).toBe("blocked");
  expect(r.source).toBe("registry");
  expect(r.minimum?.version).toBe("1.2.0");
  expect(r.minimum?.engines?.node).toBe(">=18");
  expect(r.newest?.version).toBe("2.0.0");
  expect(r.newest?.majorUpgrade).toBe(true);
  expect(
    inspectConsumer(consumer, "core", "3.2.0", metadata, true).newest?.version,
  ).toBe("4.0.0-beta.1");
});
test("supported pasted ranges take precedence and require no parent upgrade", () => {
  const r = inspectConsumer(
    { ...consumer, range: "^3" },
    "core",
    "3.2.0",
    metadata,
  );
  expect(r.status).toBe("supported");
  expect(r.source).toBe("paste");
  expect(r.minimum).toBeUndefined();
});
test("local consumers are evaluated without public release recommendations", () => {
  const r = inspectConsumer(
    { ...consumer, local: true, range: "^2" },
    "core",
    "3.2.0",
    metadata,
  );
  expect(r.status).toBe("blocked");
  expect(r.minimum).toBeUndefined();
  expect(r.note).toContain("Local/workspace");
});
test("optional declaration overrides regular declaration; peers must also allow target", () => {
  const m: PackageMetadata = {
    ...metadata,
    versions: {
      "1.0.0": {
        version: "1.0.0",
        dependencies: { core: "^2" },
        optionalDependencies: { core: "^3" },
        peerDependencies: { core: "<3.5" },
      },
    },
  };
  expect(inspectConsumer(consumer, "core", "3.2.0", m).status).toBe(
    "supported",
  );
  expect(inspectConsumer(consumer, "core", "3.9.0", m).status).toBe("blocked");
});
test("aliases match the intended package and reject switched alias targets", () => {
  const c = { ...consumer, dependencyKey: "my-core" };
  const m: PackageMetadata = {
    ...metadata,
    versions: {
      "1.0.0": { version: "1.0.0", dependencies: { "my-core": "npm:core@^2" } },
      "2.0.0": {
        version: "2.0.0",
        dependencies: { "my-core": "npm:other@^3" },
      },
      "3.0.0": { version: "3.0.0", dependencies: { "my-core": "npm:core@^3" } },
    },
  };
  const r = inspectConsumer(c, "core", "3.2.0", m);
  expect(r.status).toBe("blocked");
  expect(r.minimum?.version).toBe("3.0.0");
  expect(
    evaluate([{ field: "range", range: "npm:other@^3" }], "core", "3.2.0"),
  ).toBe("unknown");
});
test("unknown current parent release does not fabricate support", () => {
  expect(
    inspectConsumer(
      { ...consumer, version: "99.0.0" },
      "core",
      "3.2.0",
      metadata,
    ).status,
  ).toBe("unknown");
  expect(
    inspectConsumer(consumer, "core", "9.0.0", metadata).minimum,
  ).toBeUndefined();
});
test("consumer grouping preserves different declarations and excludes ancestors", () => {
  const p = parseInput(
    "core@2.0.0\n  └─ parent@1.0.0 (requires ^2)\n     └─ app@1.0.0\ncore@2.1.0\n  └─ parent@1.0.0 (requires ^2)\ncore@3.0.0\n  └─ parent@1.0.0 (requires ^3)",
  );
  const rows = collectConsumers(p, "core");
  expect(rows).toHaveLength(2);
  expect(rows[0].installedVersions).toEqual(["2.0.0", "2.1.0"]);
});
test("forward workspace roots stay local even with semantic versions", () => {
  const rows = collectConsumers(
    parseInput("app@1.0.0 /projects/app\ndependencies:\ncore 2.0.0"),
    "core",
  );
  expect(rows[0].local).toBe(true);
});

test("an alias changing back to a different unaliased package is not support", () => {
  const m: PackageMetadata = {
    name: "parent",
    "dist-tags": {},
    versions: {
      "1.0.0": { version: "1.0.0", dependencies: { alias: "npm:core@^1" } },
      "2.0.0": { version: "2.0.0", dependencies: { alias: "^3" } },
    },
  };
  expect(
    inspectConsumer({ ...consumer, dependencyKey: "alias" }, "core", "3.0.0", m)
      .minimum,
  ).toBeUndefined();
});

test("not checked is distinguished from failed or inconclusive lookups", async () => {
  const { resultPresentation } = await import("../src/compatibility");
  const row = inspectConsumer(consumer, "core", "3.2.0");
  expect(resultPresentation(row).label).toBe("Not checked");
  expect(resultPresentation(row).notChecked).toBe(true);
  expect(
    resultPresentation({ ...row, lookupState: "skipped" }).explanation,
  ).toContain("not selected");
  expect(
    resultPresentation({
      ...row,
      lookupState: "failed",
      lookupError: "Network error",
    }).label,
  ).toBe("Lookup failed");
  expect(resultPresentation({ ...row, lookupState: "loaded" }).label).toBe(
    "Unknown support",
  );
  expect(resultPresentation({ ...row, lookupState: "local" }).label).toBe(
    "Unknown support",
  );
  expect(
    resultPresentation(
      inspectConsumer({ ...consumer, range: "^3" }, "core", "3.2.0"),
    ).label,
  ).toBe("Allows target");
});

test("unsupported pasted ranges remain unknown rather than unchecked", async () => {
  const { resultPresentation } = await import("../src/compatibility");
  const view = resultPresentation(
    inspectConsumer({ ...consumer, range: "workspace:*" }, "core", "3.2.0"),
  );
  expect(view.label).toBe("Unknown support");
  expect(view.explanation).toContain("not a supported semver range");
});

test("pnpm reverse workspace roots are local consumers even with semantic versions", () => {
  const parsed = parseInput(
    "parent@1.0.0\n└── @workspace/source@0.0.0 (dependencies)\nFound 1 version of parent",
  );
  expect(collectConsumers(parsed, "parent")[0].local).toBe(true);
});
