import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { prerelease, rcompare, valid } from "semver";
import { collectConsumers, resultPresentation } from "./compatibility";
import { consumerKey, defaultPublicNames } from "./checkConsumers";
import { ConsumerCard } from "./ConsumerCard";
import { LookupSession } from "./lookupSession";
import { createRegistryClient } from "./registry";
import type { RegistryLookup } from "./registry";
import type { ParsedInput } from "./model";

export function CompatibilityPanel({
  dependency,
  parsed,
  registryLookup,
}: {
  dependency: string;
  parsed: ParsedInput;
  registryLookup?: RegistryLookup;
}) {
  const consumers = useMemo(
    () => collectConsumers(parsed, dependency),
    [parsed, dependency],
  );
  const publicCandidates = useMemo(
    () => [...defaultPublicNames(consumers)],
    [consumers],
  );
  const [publicNames, setPublicNames] = useState<Set<string>>(
    () => new Set(publicCandidates),
  );
  const session = useMemo(
    () => new LookupSession(registryLookup ?? createRegistryClient()),
    [registryLookup],
  );
  const state = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  const { rows: results, metadata, verified: targetVerified, error } = state;
  const [target, setTarget] = useState("");
  const [includePrereleases, setIncludePrereleases] = useState(false);
  const busy = state.phase !== "idle";
  useEffect(() => () => session.dispose(), [session]);
  useEffect(() => {
    session.reset(true);
    setPublicNames(defaultPublicNames(consumers));
    setTarget("");
  }, [session, consumers, dependency]);
  const versions = useMemo(
    () =>
      Object.keys(metadata?.versions ?? {})
        .filter(
          (v) => valid(v) && (includePrereleases || prerelease(v) === null),
        )
        .sort(rcompare),
    [metadata, includePrereleases],
  );
  function invalidate() {
    session.reset();
  }
  function context() {
    return {
      consumers,
      dependency,
      target: valid(target.trim())!,
      publicNames,
      includePrereleases,
    };
  }
  function offline() {
    if (valid(target.trim())) session.offline(context());
  }
  async function run(check: boolean) {
    if (!check) {
      const data = await session.loadVersions(dependency);
      if (data && !target)
        setTarget(
          data["dist-tags"].latest ??
            Object.keys(data.versions)
              .filter((v) => valid(v) && prerelease(v) === null)
              .sort(rcompare)[0] ??
            "",
        );
    } else if (valid(target.trim())) await session.start(context());
  }
  const pendingFor = (name: string) =>
    state.requests[name] === "queued" || state.requests[name] === "loading";
  const counts = results
    ? {
        supported: results.filter((r) => r.status === "supported").length,
        blocked: results.filter((r) => r.status === "blocked").length,
        unknown: results.filter(
          (r) =>
            r.status === "unknown" &&
            !pendingFor(r.consumer.name) &&
            !resultPresentation(r).notChecked,
        ).length,
        notChecked: results.filter(
          (r) =>
            !pendingFor(r.consumer.name) && resultPresentation(r).notChecked,
        ).length,
      }
    : null;
  return (
    <section className="compat-panel" aria-labelledby="compat-title">
      <div className="compat-heading">
        <div>
          <span className="eyebrow">PLAN AN UPGRADE</span>
          <h3 id="compat-title">Will my consumers allow it?</h3>
        </div>
        <span className="format-badge">npm registry</span>
      </div>
      <p className="compat-description">
        Check <strong>{dependency}</strong> against all {consumers.length}{" "}
        direct consumer declaration{consumers.length !== 1 ? "s" : ""} in this
        paste, across observed versions. List filters do not narrow this check.
      </p>
      <form
        className="compat-controls"
        onSubmit={(e) => {
          e.preventDefault();
          void run(true);
        }}
      >
        <label className="target-label">
          Target dependency version
          <input
            aria-label="Target dependency version"
            list="published-versions"
            placeholder="e.g. 3.4.0"
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              invalidate();
            }}
          />
        </label>
        <datalist id="published-versions">
          {versions.map((v) => (
            <option key={v} value={v}>
              {v === metadata?.["dist-tags"].latest ? "latest" : ""}
            </option>
          ))}
        </datalist>
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => void run(false)}
        >
          {state.phase === "versions" ? "Loading…" : "Load published versions"}
        </button>
        <label className="check-label prerelease-option">
          <input
            type="checkbox"
            checked={includePrereleases}
            onChange={(e) => {
              setIncludePrereleases(e.target.checked);
              invalidate();
            }}
          />
          Include prerelease parent recommendations
        </label>
        {publicCandidates.length > 0 && (
          <fieldset className="lookup-selection">
            <legend>
              Consumer names for npm lookup — uncheck private names to exclude
            </legend>
            <div className="lookup-shortcuts">
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setPublicNames(new Set(publicCandidates));
                  invalidate();
                }}
              >
                Select all listed names
              </button>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setPublicNames(new Set());
                  invalidate();
                }}
              >
                Select none
              </button>
            </div>
            <div className="lookup-names">
              {publicCandidates.map((name) => (
                <label className="check-label" key={name}>
                  <input
                    type="checkbox"
                    checked={publicNames.has(name)}
                    onChange={(e) => {
                      setPublicNames((previous) => {
                        const next = new Set(previous);
                        if (e.target.checked) next.add(name);
                        else next.delete(name);
                        return next;
                      });
                      invalidate();
                    }}
                  />
                  <span>{name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <p className="compat-disclosure">
          Load versions sends <strong>{dependency}</strong> to
          registry.npmjs.org. Check via npm sends that name plus the{" "}
          {publicNames.size} checked consumer name
          {publicNames.size !== 1 ? "s" : ""} above. No tree content or
          credentials are sent. Unchecked names stay local.
        </p>
        <div className="compat-check-buttons">
          <button
            className="primary-button"
            disabled={busy || !valid(target.trim()) || !consumers.length}
          >
            {state.phase === "target" || state.phase === "consumers"
              ? "Checking consumers…"
              : "Check via npm"}
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!valid(target.trim()) || !consumers.length}
            onClick={offline}
          >
            Check pasted ranges offline
          </button>
        </div>
      </form>
      <p className="compat-meta compat-version-meta">
        {metadata
          ? `${versions.length} ${includePrereleases ? "published" : "stable"} versions available · latest tag: ${metadata["dist-tags"].latest ?? "not set"}.`
          : "Published versions load on request. Consumer names are selected by default; exclude private names before checking."}
      </p>
      {!consumers.length && (
        <p className="compat-note">
          No direct consumer edges were supplied for this package. Paste its why
          output to check consumers.
        </p>
      )}
      <div className="compat-global-error">
        {error && (
          <p className="compat-error" role="alert">
            {error}{" "}
            <button
              className="text-button"
              onClick={() => void run(!!valid(target.trim()))}
            >
              Retry
            </button>
          </p>
        )}
      </div>
      <div className="compat-progress" role="status" aria-live="polite">
        <p className="compat-note">
          {state.phase === "versions"
            ? "Loading published versions…"
            : state.phase === "target"
              ? "Validating the target version…"
              : state.phase === "consumers"
                ? "Consumer lookups are updating below…"
                : ""}
        </p>
        {counts && (
          <p className="compat-summary">
            <span className="status-supported">
              {counts.supported} allow target
            </span>
            <span className="status-blocked">
              {counts.blocked} outside range
            </span>
            <span>
              {
                Object.values(state.requests).filter(
                  (s) => s === "queued" || s === "loading",
                ).length
              }{" "}
              pending
            </span>
            <span>{counts.notChecked} not checked</span>
            <span>{counts.unknown} unknown</span>
          </p>
        )}
      </div>
      {results && (
        <>
          <p className="compat-meta">
            {targetVerified
              ? `${dependency}@${valid(target.trim())} is published on npm.`
              : state.phase === "target"
                ? "Target publication is being verified. Rows below show the pasted declarations."
                : "Target publication was not verified; only pasted ranges can be evaluated."}
          </p>
          <p className="compat-meta">
            Package names and upgrade versions open npmgraph ↗ in a new tab,
            focused on {dependency}. Graphs use registry-resolved versions,
            which can differ from the checked target or your lockfile.
          </p>
          <div className="compat-results">
            {results.map((row) => (
              <ConsumerCard
                key={consumerKey(row.consumer)}
                row={row}
                dependency={dependency}
                request={state.requests[row.consumer.name]}
                onRetry={(name) => void session.retry(name)}
              />
            ))}
          </div>
        </>
      )}
      <p className="compat-limit">
        Checks declared ranges, not runtime or TypeScript compatibility.
        Recommendations exclude deprecated releases and downgrades. They cover
        direct parents only; check their own parents before upgrading a
        transitive package. Metadata is cached in memory for five minutes. No
        dependency files are changed.
      </p>
    </section>
  );
}
