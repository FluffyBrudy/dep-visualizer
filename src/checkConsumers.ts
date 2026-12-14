import { inspectConsumer } from "./compatibility";
import type { Consumer, ConsumerResult } from "./compatibility";
import type { RegistryLookup } from "./registry";
export type RequestState = "queued" | "loading" | "succeeded" | "failed";
export interface PackageUpdate {
  name: string;
  state: RequestState;
  rows?: ConsumerResult[];
}
export function consumerKey(c: Consumer): string {
  return JSON.stringify([c.name, c.version, c.dependencyKey, c.range, c.local]);
}
export function defaultPublicNames(consumers: Consumer[]): Set<string> {
  return new Set(consumers.filter((c) => !c.local).map((c) => c.name));
}
export function initialConsumerResults(
  consumers: Consumer[],
  dependency: string,
  target: string,
  publicNames: ReadonlySet<string>,
): ConsumerResult[] {
  return consumers.map((c) => {
    const row = inspectConsumer(c, dependency, target);
    if (!c.local && !publicNames.has(c.name)) {
      row.lookupState = "skipped";
      row.note =
        "Excluded from npm lookup. Only its pasted range was checked; no parent releases were fetched.";
    }
    return row;
  });
}
export async function checkConsumers(
  consumers: Consumer[],
  dependency: string,
  target: string,
  lookup: RegistryLookup,
  publicNames: ReadonlySet<string>,
  includePrereleases: boolean,
  signal: AbortSignal,
  options?: { onUpdate?: (update: PackageUpdate) => void },
): Promise<ConsumerResult[]> {
  const names = [...defaultPublicNames(consumers)].filter((name) =>
    publicNames.has(name),
  );
  let rows = initialConsumerResults(consumers, dependency, target, publicNames),
    cursor = 0;
  const emit = (update: PackageUpdate) => {
    signal.throwIfAborted();
    options?.onUpdate?.(update);
  };
  for (const name of names) emit({ name, state: "queued" });
  await Promise.all(
    Array.from({ length: Math.min(4, names.length) }, async () => {
      while (cursor < names.length) {
        signal.throwIfAborted();
        const name = names[cursor++];
        emit({ name, state: "loading" });
        try {
          const metadata = await lookup(name, signal);
          signal.throwIfAborted();
          rows = rows.map((row) =>
            row.consumer.name === name && !row.consumer.local
              ? inspectConsumer(
                  row.consumer,
                  dependency,
                  target,
                  metadata,
                  includePrereleases,
                )
              : row,
          );
          emit({ name, state: "succeeded", rows: [...rows] });
        } catch (error) {
          signal.throwIfAborted();
          rows = rows.map((row) =>
            row.consumer.name === name && !row.consumer.local
              ? inspectConsumer(
                  row.consumer,
                  dependency,
                  target,
                  undefined,
                  includePrereleases,
                  (error as Error).message,
                )
              : row,
          );
          emit({ name, state: "failed", rows: [...rows] });
        }
      }
    }),
  );
  signal.throwIfAborted();
  return rows;
}
