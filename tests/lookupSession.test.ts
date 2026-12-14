import { expect, test } from "bun:test";
import { LookupSession } from "../src/lookupSession";
import { consumerKey, defaultPublicNames } from "../src/checkConsumers";
import { resultPresentation } from "../src/compatibility";
import type { Consumer, PackageMetadata } from "../src/compatibility";
import type { CheckContext } from "../src/lookupSession";
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const meta = (name: string): PackageMetadata => ({
  name,
  "dist-tags": { latest: "2.0.0" },
  versions: {
    "1.0.0": { version: "1.0.0", dependencies: { core: "^1" } },
    "2.0.0": { version: "2.0.0", dependencies: { core: "^2" } },
  },
});
const consumer = (name: string, local = false): Consumer => ({
  name,
  version: "1.0.0",
  dependencyKey: "core",
  installedVersions: ["1.0.0"],
  local,
});
function context(
  consumers = [consumer("parent-a"), consumer("parent-b")],
): CheckContext {
  return {
    consumers,
    dependency: "core",
    target: "2.0.0",
    publicNames: defaultPublicNames(consumers),
    includePrereleases: false,
  };
}
async function until(check: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("Condition did not become true");
}

test("default selection excludes workspace roots; offline checks request nothing", () => {
  const consumers = [consumer("public"), consumer("workspace", true)];
  expect([...defaultPublicNames(consumers)]).toEqual(["public"]);
  let calls = 0;
  const s = new LookupSession(async (name) => {
    calls++;
    return meta(name);
  });
  s.offline(context(consumers));
  expect(calls).toBe(0);
  expect(s.getSnapshot().rows).toHaveLength(2);
  expect(s.getSnapshot().verified).toBe(false);
  expect(s.getSnapshot().requests).toEqual({});
});
test("cards appear before target validation; grouped consumers update progressively", async () => {
  const root = deferred<PackageMetadata>(),
    a = deferred<PackageMetadata>(),
    b = deferred<PackageMetadata>();
  const calls: string[] = [];
  const s = new LookupSession(async (name) => {
    calls.push(name);
    return name === "core"
      ? root.promise
      : name === "parent-a"
        ? a.promise
        : b.promise;
  });
  const ctx = context([
    consumer("parent-a"),
    consumer("parent-b"),
    { ...consumer("parent-a"), version: "2.0.0" },
    consumer("workspace", true),
    consumer("private"),
  ]);
  ctx.publicNames = new Set(["parent-a", "parent-b"]);
  const work = s.start(ctx);
  expect(s.getSnapshot().rows).toHaveLength(5);
  expect(s.getSnapshot().requests["parent-a"]).toBe("queued");
  await until(() => calls.length === 1);
  expect(calls).toEqual(["core"]);
  root.resolve(meta("core"));
  await until(() => calls.length === 3);
  a.resolve(meta("parent-a"));
  await until(() => s.getSnapshot().requests["parent-a"] === "succeeded");
  expect(s.getSnapshot().requests["parent-b"]).toBe("loading");
  expect(s.getSnapshot().rows![0].minimum?.version).toBe("2.0.0");
  expect(s.getSnapshot().rows![2].status).toBe("supported");
  expect(s.getSnapshot().rows![4].lookupState).toBe("skipped");
  b.resolve(meta("parent-b"));
  await work;
  expect(calls).toEqual(["core", "parent-a", "parent-b"]);
  expect(s.getSnapshot().phase).toBe("idle");
});
test("retry preserves mounted data, bypasses cache, and refreshes only the failed package", async () => {
  const retry = deferred<PackageMetadata>();
  const calls: { name: string; force?: boolean }[] = [];
  let attempts = 0;
  const s = new LookupSession(async (name, _signal, options) => {
    calls.push({ name, force: options?.forceRefresh });
    if (name === "parent-a") {
      if (++attempts === 1) throw new Error("Network error");
      return retry.promise;
    }
    return meta(name);
  });
  await s.start(context());
  const old = s.getSnapshot().rows!,
    b = old[1],
    keys = old.map((r) => consumerKey(r.consumer));
  const work = s.retry("parent-a");
  expect(s.getSnapshot().rows).toBe(old);
  expect(s.getSnapshot().requests["parent-a"]).toBe("loading");
  await until(() => attempts === 2);
  retry.resolve(meta("parent-a"));
  await work;
  expect(calls.map((c) => c.name)).toEqual([
    "core",
    "parent-a",
    "parent-b",
    "parent-a",
  ]);
  expect(calls.at(-1)?.force).toBe(true);
  expect(s.getSnapshot().rows![1]).toBe(b);
  expect(s.getSnapshot().rows!.map((r) => consumerKey(r.consumer))).toEqual(
    keys,
  );
  expect(s.getSnapshot().rows![0].lookupError).toBeUndefined();
});
test("later background results do not overwrite a completed individual retry", async () => {
  const b = deferred<PackageMetadata>();
  let attempts = 0;
  const s = new LookupSession(async (name) => {
    if (name === "parent-a" && ++attempts === 1) throw new Error("fail once");
    if (name === "parent-b") return b.promise;
    return meta(name);
  });
  const work = s.start(context());
  await until(() => s.getSnapshot().requests["parent-a"] === "failed");
  await s.retry("parent-a");
  expect(s.getSnapshot().rows![0].lookupState).toBe("loaded");
  b.resolve(meta("parent-b"));
  await work;
  expect(s.getSnapshot().rows![0].lookupState).toBe("loaded");
  expect(s.getSnapshot().requests["parent-a"]).toBe("succeeded");
});
test("failed retry keeps other rows unchanged and exposes one retryable failure", async () => {
  const s = new LookupSession(async (name) => {
    if (name === "parent-a") throw new Error("still offline");
    return meta(name);
  });
  await s.start(context());
  const b = s.getSnapshot().rows![1];
  await s.retry("parent-a");
  expect(s.getSnapshot().requests["parent-a"]).toBe("failed");
  expect(s.getSnapshot().rows![0].lookupError).toBe("still offline");
  expect(s.getSnapshot().rows![1]).toBe(b);
});
test("invalid target never starts consumer requests", async () => {
  const calls: string[] = [];
  const s = new LookupSession(async (name) => {
    calls.push(name);
    return meta(name);
  });
  await s.start({ ...context(), target: "99.0.0" });
  expect(calls).toEqual(["core"]);
  expect(s.getSnapshot().verified).toBe(false);
  expect(s.getSnapshot().requests).toEqual({});
  expect(s.getSnapshot().error).toContain("not published");
});
test("successful but inconclusive metadata does not automatically retry", async () => {
  let calls = 0;
  const s = new LookupSession(async (name) => {
    calls++;
    return name === "core"
      ? meta(name)
      : { name, "dist-tags": {}, versions: { "1.0.0": { version: "1.0.0" } } };
  });
  await s.start(context([consumer("parent-a")]));
  expect(resultPresentation(s.getSnapshot().rows![0]).label).toBe(
    "Unknown support",
  );
  expect(s.getSnapshot().requests["parent-a"]).toBe("succeeded");
  await s.retry("parent-a");
  expect(calls).toBe(2);
});
test("reset cancels queued work and ignores late responses from superseded context", async () => {
  const root = deferred<PackageMetadata>();
  let calls = 0;
  const signals: AbortSignal[] = [];
  const s = new LookupSession(async (name, signal) => {
    calls++;
    signals.push(signal!);
    return calls === 1 ? root.promise : meta(name);
  });
  const old = s.start(context());
  await until(() => calls === 1);
  s.reset();
  const now = s.start({ ...context(), target: "1.0.0" });
  root.resolve(meta("core"));
  await Promise.all([old, now]);
  expect(signals[0].aborted).toBe(true);
  expect(s.getSnapshot().rows![0].status).toBe("supported");
  expect(s.getSnapshot().error).toBe("");
});
test("excluded names and local roots never receive requests", async () => {
  const calls: string[] = [];
  const s = new LookupSession(async (name) => {
    calls.push(name);
    return meta(name);
  });
  const ctx = context([
    consumer("private"),
    consumer("workspace", true),
    consumer("public"),
  ]);
  ctx.publicNames = new Set(["public", "workspace"]);
  await s.start(ctx);
  expect(calls).toEqual(["core", "public"]);
});
test("combined automatic requests and retries never exceed four in flight", async () => {
  let active = 0,
    max = 0,
    aCalls = 0;
  const s = new LookupSession(async (name) => {
    active++;
    max = Math.max(max, active);
    try {
      await new Promise((r) => setTimeout(r, 3));
      if (name === "parent-a" && ++aCalls === 1) throw new Error("retry me");
      return meta(name);
    } finally {
      active--;
    }
  });
  const ctx = context(
    [
      "parent-a",
      "parent-b",
      "parent-c",
      "parent-d",
      "parent-e",
      "parent-f",
    ].map((name) => consumer(name)),
  );
  const work = s.start(ctx);
  await until(() => s.getSnapshot().requests["parent-a"] === "failed");
  const retry = s.retry("parent-a");
  await Promise.all([work, retry]);
  expect(max).toBeLessThanOrEqual(4);
  expect(aCalls).toBe(2);
});
