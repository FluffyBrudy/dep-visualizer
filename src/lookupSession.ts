import { valid } from "semver";
import { limitLookup } from "./requestQueue";
import { inspectConsumer } from "./compatibility";
import type {
  Consumer,
  ConsumerResult,
  PackageMetadata,
} from "./compatibility";
import {
  checkConsumers,
  consumerKey,
  initialConsumerResults,
} from "./checkConsumers";
import type { RequestState } from "./checkConsumers";
import type { RegistryLookup } from "./registry";
export interface CheckContext {
  consumers: Consumer[];
  dependency: string;
  target: string;
  publicNames: ReadonlySet<string>;
  includePrereleases: boolean;
}
export interface LookupSnapshot {
  rows: ConsumerResult[] | null;
  requests: Record<string, RequestState>;
  phase: "idle" | "versions" | "target" | "consumers";
  metadata: PackageMetadata | null;
  verified: boolean;
  error: string;
}
export class LookupSession {
  private generation = 0;
  private controllers = new Set<AbortController>();
  private listeners = new Set<() => void>();
  private context?: CheckContext;
  private state: LookupSnapshot = {
    rows: null,
    requests: {},
    phase: "idle",
    metadata: null,
    verified: false,
    error: "",
  };
  constructor(private lookup: RegistryLookup) {
    this.lookup = limitLookup(lookup);
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<LookupSnapshot>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  dispose = () => {
    this.generation++;
    for (const c of this.controllers) c.abort();
    this.controllers.clear();
  };
  reset = (clearMetadata = false) => {
    this.dispose();
    this.context = undefined;
    this.publish({
      ...(clearMetadata ? { metadata: null } : {}),
      rows: null,
      requests: {},
      phase: "idle",
      verified: false,
      error: "",
    });
  };
  private active(generation: number, controller: AbortController) {
    return generation === this.generation && !controller.signal.aborted;
  }
  async loadVersions(dependency: string): Promise<PackageMetadata | undefined> {
    const generation = this.generation,
      c = new AbortController();
    this.controllers.add(c);
    this.publish({ phase: "versions", error: "" });
    try {
      const data = await this.lookup(dependency, c.signal);
      if (!this.active(generation, c)) return;
      this.publish({ metadata: data });
      return data;
    } catch (e) {
      if (this.active(generation, c))
        this.publish({ error: (e as Error).message });
    } finally {
      this.controllers.delete(c);
      if (this.active(generation, c)) this.publish({ phase: "idle" });
    }
  }
  offline(context: CheckContext) {
    this.reset();
    this.publish({
      rows: context.consumers.map((c) => {
        const row = inspectConsumer(c, context.dependency, context.target);
        if (!c.local)
          row.note = "Offline check: no parent releases were fetched.";
        return row;
      }),
    });
  }
  async start(context: CheckContext): Promise<void> {
    // Freeze the request context so subsequent UI edits cannot change in-flight work.
    const ctx = { ...context, publicNames: new Set(context.publicNames) };
    const old = this.context;
    const same =
      old?.dependency === ctx.dependency &&
      old.target === ctx.target &&
      old.consumers === ctx.consumers &&
      old.includePrereleases === ctx.includePrereleases &&
      JSON.stringify([...old.publicNames].sort()) ===
        JSON.stringify([...ctx.publicNames].sort());
    const rows =
      same && this.state.rows
        ? this.state.rows
        : initialConsumerResults(
            ctx.consumers,
            ctx.dependency,
            ctx.target,
            ctx.publicNames,
          );
    this.dispose();
    this.context = ctx;
    const generation = this.generation,
      c = new AbortController();
    this.controllers.add(c);
    const requests = Object.fromEntries(
      ctx.consumers
        .filter((row) => !row.local && ctx.publicNames.has(row.name))
        .map((row) => [row.name, "queued" as const]),
    );
    this.publish({
      rows,
      requests,
      phase: "target",
      verified: false,
      error: "",
    });
    try {
      const data = await this.lookup(ctx.dependency, c.signal);
      if (!this.active(generation, c)) return;
      this.publish({ metadata: data });
      if (!valid(ctx.target) || !Object.hasOwn(data.versions, ctx.target))
        throw new Error(
          `${ctx.dependency}@${ctx.target} is not published on public npm. Choose a published exact version, or use the offline range check.`,
        );
      this.publish({ verified: true, phase: "consumers" });
      await checkConsumers(
        ctx.consumers,
        ctx.dependency,
        ctx.target,
        this.lookup,
        ctx.publicNames,
        ctx.includePrereleases,
        c.signal,
        {
          onUpdate: (update) => {
            if (!this.active(generation, c)) return;
            this.publish({
              requests: { ...this.state.requests, [update.name]: update.state },
              ...(update.rows
                ? {
                    rows: this.state.rows!.map((previous) => {
                      if (
                        previous.consumer.name !== update.name ||
                        previous.consumer.local
                      )
                        return previous;
                      const fresh = update.rows!.find(
                        (row) =>
                          consumerKey(row.consumer) ===
                          consumerKey(previous.consumer),
                      )!;
                      return update.state === "failed" &&
                        previous.lookupState === "loaded"
                        ? {
                            ...previous,
                            lookupState: "failed" as const,
                            lookupError: fresh.lookupError,
                          }
                        : fresh;
                    }),
                  }
                : {}),
            });
          },
        },
      );
    } catch (e) {
      if (this.active(generation, c))
        this.publish({
          error: (e as Error).message,
          requests: this.state.verified ? this.state.requests : {},
        });
    } finally {
      this.controllers.delete(c);
      if (this.active(generation, c)) this.publish({ phase: "idle" });
    }
  }
  async retry(name: string): Promise<void> {
    const ctx = this.context;
    if (
      !ctx ||
      !this.state.verified ||
      !ctx.publicNames.has(name) ||
      this.state.requests[name] !== "failed"
    )
      return;
    const generation = this.generation,
      c = new AbortController();
    this.controllers.add(c);
    // Preserve every result until fresh metadata arrives. Only this package changes.
    this.publish({ requests: { ...this.state.requests, [name]: "loading" } });
    try {
      const data = await this.lookup(name, c.signal, { forceRefresh: true });
      if (!this.active(generation, c)) return;
      this.publish({
        requests: { ...this.state.requests, [name]: "succeeded" },
        rows: this.state.rows!.map((row) =>
          row.consumer.name === name && !row.consumer.local
            ? inspectConsumer(
                row.consumer,
                ctx.dependency,
                ctx.target,
                data,
                ctx.includePrereleases,
              )
            : row,
        ),
      });
    } catch (e) {
      if (this.active(generation, c))
        this.publish({
          requests: { ...this.state.requests, [name]: "failed" },
          rows: this.state.rows!.map((row) =>
            row.consumer.name === name && !row.consumer.local
              ? {
                  ...row,
                  lookupState: "failed",
                  lookupError: (e as Error).message,
                }
              : row,
          ),
        });
    } finally {
      this.controllers.delete(c);
    }
  }
}
