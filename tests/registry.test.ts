import { expect, test } from "bun:test";
import { createRegistryClient } from "../src/registry";
import { checkConsumers } from "../src/checkConsumers";
import type { Consumer, PackageMetadata } from "../src/compatibility";
const metadata = (name = "parent"): PackageMetadata => ({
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
  range: "^1",
  installedVersions: ["1.0.0"],
  local,
});
test("registry client uses encoded fixed host, no credentials/referrer, and caches success", async () => {
  const calls: { url: string; options?: RequestInit }[] = [];
  const client = createRegistryClient((async (url, options) => {
    calls.push({ url: String(url), options });
    return Response.json(metadata("@scope/parent"));
  }) as typeof fetch);
  await client("@scope/parent");
  await client("@scope/parent");
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("https://registry.npmjs.org/%40scope%2Fparent");
  expect(calls[0].options?.credentials).toBe("omit");
  expect(calls[0].options?.referrerPolicy).toBe("no-referrer");
});
test("registry handles not found, limits, server errors, bad JSON, malformed manifests", async () => {
  for (const [status, message] of [
    [404, "Not found"],
    [429, "rate limit"],
    [503, "503"],
  ] as const) {
    const client = createRegistryClient(
      (async () => new Response("", { status })) as typeof fetch,
    );
    await expect(client("parent")).rejects.toThrow(message);
  }
  await expect(
    createRegistryClient(
      (async () => new Response("not JSON")) as typeof fetch,
    )("p"),
  ).rejects.toThrow("invalid JSON");
  await expect(
    createRegistryClient((async () => Response.json({})) as typeof fetch)("p"),
  ).rejects.toThrow("invalid package");
  await expect(
    createRegistryClient((async () =>
      Response.json({ versions: { "1.0.0": null } })) as typeof fetch)("p"),
  ).rejects.toThrow("invalid release");
});
test("network errors are retryable and failures are not cached", async () => {
  let calls = 0;
  const client = createRegistryClient((async () => {
    if (++calls === 1) throw new TypeError("network");
    return Response.json(metadata());
  }) as typeof fetch);
  await expect(client("parent")).rejects.toThrow("Could not reach npm");
  expect((await client("parent")).name).toBe("parent");
  expect(calls).toBe(2);
});
test("already aborted lookup never requests even cached metadata", async () => {
  let calls = 0;
  const client = createRegistryClient((async () => {
    calls++;
    return Response.json(metadata());
  }) as typeof fetch);
  await client("parent");
  const abort = new AbortController();
  abort.abort();
  await expect(client("parent", abort.signal)).rejects.toThrow();
  expect(calls).toBe(1);
});
test("only selected public consumer names are sent, with duplicates grouped and local roots excluded", async () => {
  const requested: string[] = [];
  const rows = await checkConsumers(
    [
      consumer("public"),
      consumer("private"),
      consumer("workspace", true),
      { ...consumer("public"), version: "2.0.0" },
    ],
    "core",
    "2.0.0",
    async (name) => {
      requested.push(name);
      return metadata(name);
    },
    new Set(["public", "workspace"]),
    false,
    new AbortController().signal,
  );
  expect(requested).toEqual(["public"]);
  expect(rows).toHaveLength(4);
  expect(rows[0].minimum?.version).toBe("2.0.0");
  expect(rows[1].note).toContain("Excluded");
  expect(rows[1].minimum).toBeUndefined();
});
test("consumer lookups limit concurrency and preserve other results after a package fails", async () => {
  let active = 0,
    max = 0;
  const names = Array.from({ length: 9 }, (_, i) => `parent-${i}`);
  const rows = await checkConsumers(
    names.map((name) => consumer(name)),
    "core",
    "2.0.0",
    async (name) => {
      active++;
      max = Math.max(max, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active--;
      if (name === "parent-1") throw new Error("not published");
      return metadata(name);
    },
    new Set(names),
    false,
    new AbortController().signal,
  );
  expect(max).toBe(4);
  expect(rows[1].lookupError).toBe("not published");
  expect(rows[1].status).toBe("blocked");
  expect(rows[2].minimum?.version).toBe("2.0.0");
});
test("cancellation stops queued consumer requests", async () => {
  const abort = new AbortController();
  let calls = 0;
  const names = Array.from({ length: 9 }, (_, i) => `parent-${i}`);
  await expect(
    checkConsumers(
      names.map((name) => consumer(name)),
      "core",
      "2.0.0",
      async (name) => {
        calls++;
        abort.abort();
        throw new DOMException("Aborted", "AbortError");
      },
      new Set(names),
      false,
      abort.signal,
    ),
  ).rejects.toThrow();
  expect(calls).toBeLessThanOrEqual(4);
});

test("jsPDF optional DOMPurify range survives registry normalization and consumer checks", async () => {
  let calls = 0;
  const client = createRegistryClient((async () => {
    calls++;
    return Response.json({
      name: "jspdf",
      "dist-tags": { latest: "4.2.1" },
      versions: {
        "4.0.0": {
          version: "4.0.0",
          dependencies: { fflate: "^0.8.1" },
          optionalDependencies: { dompurify: "^3.2.4" },
        },
        "4.2.1": {
          version: "4.2.1",
          dependencies: { fflate: "^0.8.1" },
          optionalDependencies: { dompurify: "^3.3.1" },
        },
      },
    });
  }) as typeof fetch);
  const c: Consumer = {
    name: "jspdf",
    version: "4.2.1",
    dependencyKey: "dompurify",
    installedVersions: ["3.4.13"],
    local: false,
  };
  const skipped = await checkConsumers(
    [c],
    "dompurify",
    "3.4.13",
    client,
    new Set(),
    false,
    new AbortController().signal,
  );
  expect(calls).toBe(0);
  expect(skipped[0].lookupState).toBe("skipped");
  const checked = await checkConsumers(
    [c],
    "dompurify",
    "3.4.13",
    client,
    new Set(["jspdf"]),
    false,
    new AbortController().signal,
  );
  expect(calls).toBe(1);
  expect(checked[0].lookupState).toBe("loaded");
  expect(checked[0].status).toBe("supported");
  expect(checked[0].constraints).toEqual([
    { field: "optionalDependencies", range: "^3.3.1" },
  ]);
  expect(checked[0].minimum).toBeUndefined();
});

test("force refresh bypasses memory cache and reloads browser cache", async () => {
  const options: RequestInit[] = [];
  let call = 0;
  const client = createRegistryClient((async (_url, init) => {
    options.push(init!);
    call++;
    return Response.json({
      ...metadata(),
      "dist-tags": { latest: call === 1 ? "1.0.0" : "2.0.0" },
    });
  }) as typeof fetch);
  expect((await client("parent"))["dist-tags"].latest).toBe("1.0.0");
  await client("parent");
  expect(call).toBe(1);
  expect(
    (await client("parent", undefined, { forceRefresh: true }))["dist-tags"]
      .latest,
  ).toBe("2.0.0");
  expect(options.at(-1)?.cache).toBe("reload");
  await client("parent");
  expect(call).toBe(2);
});
