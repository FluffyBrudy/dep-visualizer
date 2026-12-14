import type { Manifest, PackageMetadata } from "./compatibility";
export type RegistryLookup = (
  name: string,
  signal?: AbortSignal,
  options?: { forceRefresh?: boolean },
) => Promise<PackageMetadata>;
// This adapter is called only by explicit lookup actions for reviewed package names.
export function createRegistryClient(
  fetcher: typeof fetch = fetch,
): RegistryLookup {
  const cache = new Map<string, { time: number; data: PackageMetadata }>();
  return async (name, signal, options) => {
    signal?.throwIfAborted();
    const cached = cache.get(name);
    if (!options?.forceRefresh && cached && Date.now() - cached.time < 300_000)
      return cached.data;
    const timeout = AbortSignal.timeout(25_000);
    let response: Response;
    try {
      response = await fetcher(
        `https://registry.npmjs.org/${encodeURIComponent(name)}`,
        {
          headers: { Accept: "application/vnd.npm.install-v1+json" },
          cache: options?.forceRefresh ? "reload" : "default",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        },
      );
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error(
        "Could not reach npm (network, browser access, or timeout). Try again.",
      );
    }
    if (response.status === 404)
      throw new Error(
        "Not found on public npm. This may be a private or unpublished package.",
      );
    if (response.status === 429)
      throw new Error("npm rate limit reached. Wait a moment and retry.");
    if (!response.ok)
      throw new Error(`npm returned ${response.status}. Try again.`);
    let value;
    try {
      value = await response.json();
    } catch {
      throw new Error("npm returned invalid JSON.");
    }
    if (
      !value ||
      typeof value !== "object" ||
      !value.versions ||
      typeof value.versions !== "object" ||
      Array.isArray(value.versions)
    )
      throw new Error("npm returned invalid package metadata.");
    const stringMap = (input: unknown): Record<string, string> | undefined =>
      input && typeof input === "object" && !Array.isArray(input)
        ? Object.fromEntries(
            Object.entries(input).filter(
              (pair): pair is [string, string] => typeof pair[1] === "string",
            ),
          )
        : undefined;
    const versions: Record<string, Manifest> = Object.create(null);
    for (const [version, raw] of Object.entries(value.versions)) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw new Error("npm returned an invalid release record.");
      const m = raw as Record<string, unknown>;
      versions[version] = {
        version,
        dependencies: stringMap(m.dependencies),
        optionalDependencies: stringMap(m.optionalDependencies),
        peerDependencies: stringMap(m.peerDependencies),
        engines: stringMap(m.engines),
        deprecated: typeof m.deprecated === "string" ? m.deprecated : undefined,
      };
    }
    signal?.throwIfAborted();
    const data: PackageMetadata = {
      name,
      versions,
      "dist-tags": stringMap(value["dist-tags"]) ?? {},
    };
    cache.set(name, { time: Date.now(), data });
    return data;
  };
}
