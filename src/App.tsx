import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { emptySession, readSession, writeSession } from "./session";
import { ThemeToggle } from "./ThemeToggle";
import { CompatibilityPanel } from "./CompatibilityPanel";
import { createAnalysis } from "./analysis";
import { parseInput } from "./parser";
import { samples } from "./samples";
import type { DependencyPath, Format, Occurrence, ParsedInput } from "./model";

const formatNames: Record<Format, string> = {
  auto: "Auto-detect format",
  bun: "Bun · reverse tree",
  "pnpm-reverse": "pnpm · reverse tree",
  "pnpm-forward": "pnpm · legacy forward",
  "pnpm-json": "pnpm · JSON",
};
const versionLabel = (version: string | null) => version ?? "Unknown version";
function Icon({
  name,
  size = 18,
}: {
  name:
    | "branch"
    | "search"
    | "arrow"
    | "upload"
    | "shield"
    | "close"
    | "download"
    | "chevron"
    | "box";
  size?: number;
}) {
  const paths = {
    branch:
      "M6 3v12a3 3 0 0 0 3 3h9M6 8h8a4 4 0 0 0 4-4M3 3h6M15 3h6M15 15l3 3-3 3",
    search: "m21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
    arrow: "M4 12h16m-6-6 6 6-6 6",
    upload: "M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5",
    shield: "M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6l-8-3m-4 9 3 3 5-6",
    close: "m6 6 12 12M6 18 18 6",
    download: "M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4",
    chevron: "m9 5 7 7-7 7",
    box: "m12 3 9 5v9l-9 5-9-5V8l9-5m-9 5 9 5 9-5M12 13v9m-5-17 9 5",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
function PathRow({ path, query }: { path: DependencyPath; query: string }) {
  const chain = [...path.nodes].reverse();
  return (
    <details className="path-row">
      <summary>
        <span className="path-preview">
          {chain.map((node, i) => (
            <span className="path-fragment" key={node.id}>
              {i > 0 && <span className="path-arrow">→</span>}
              <span
                className={
                  query.trim() &&
                  node.name.toLowerCase().includes(query.trim().toLowerCase())
                    ? "highlight"
                    : ""
                }
              >
                {node.name}
              </span>
            </span>
          ))}
        </span>
        <Icon name="chevron" size={14} />
      </summary>
      <ol className="path-nodes">
        {chain.map((node, i) => (
          <li key={node.id}>
            <span>
              <strong>{node.name}</strong>{" "}
              <code>{versionLabel(node.version)}</code>
              {node.alias && <small>alias: {node.alias}</small>}
            </span>
            {i < chain.length - 1 && (
              <small>
                requires{" "}
                <code>
                  {path.ranges[path.ranges.length - 1 - i] ??
                    "range not supplied"}
                </code>
              </small>
            )}
            {node.dependencyType && <small>{node.dependencyType}</small>}
            <small className="source-ref">
              {node.source.line
                ? `Source line ${node.source.line}`
                : node.source.jsonPath}
            </small>
          </li>
        ))}
      </ol>
      {path.markers.length > 0 && (
        <p className="path-note">
          {path.markers.join(" · ")} — this branch may omit further consumers.
        </p>
      )}
    </details>
  );
}
export function App() {
  const [analysisRevision, setAnalysisRevision] = useState(0);
  const [restored] = useState(readSession);
  const [input, setInput] = useState(restored.input);
  const [format, setFormat] = useState<Format>(restored.format);
  const [parsed, setParsed] = useState<ParsedInput | null>(() =>
    restored.source ? parseInput(restored.source.input, restored.source.format) : null);
  const [source, setSource] = useState(restored.source ?? { input: "", format: "auto" as Format });
  const [inputOpen, setInputOpen] = useState(restored.inputOpen);
  const [packageQuery, setPackageQuery] = useState(restored.packageQuery);
  const [consumerQuery, setConsumerQuery] = useState(restored.consumerQuery);
  const [directOnly, setDirectOnly] = useState(restored.directOnly);
  const [duplicatesOnly, setDuplicatesOnly] = useState(restored.duplicatesOnly);
  const [selected, setSelected] = useState<string | null>(restored.selected);
  const [versionFilter, setVersionFilter] = useState<string | null | undefined>(restored.versionFilter);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    const snapshot = { schemaVersion: 1 as const, input, format, source: parsed ? source : null,
      inputOpen, packageQuery, consumerQuery, directOnly, duplicatesOnly, selected, versionFilter };
    const save = () => setSaveFailed(!writeSession(snapshot));
    // Debounce large pastes, but flush immediately when the page is refreshed or left.
    const timer = window.setTimeout(save, 250);
    window.addEventListener("pagehide", save);
    const onHidden = () => { if (document.visibilityState === "hidden") save(); };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [input, format, parsed, source, inputOpen, packageQuery, consumerQuery, directOnly, duplicatesOnly, selected, versionFilter]);
  const [status, setStatus] = useState("");
  const pkgQ = useDeferredValue(packageQuery),
    consumerQ = useDeferredValue(consumerQuery);
  const analysis = useMemo(
    () => (parsed ? createAnalysis(parsed) : null),
    [parsed],
  );
  const summaries = useMemo(
    () =>
      analysis?.summaries(pkgQ, consumerQ, directOnly, duplicatesOnly) ?? [],
    [analysis, pkgQ, consumerQ, directOnly, duplicatesOnly],
  );
  const active = summaries.find((p) => p.name === selected) ?? summaries[0];
  const duplicates = useMemo(
    () => analysis?.summaries("", "", false, true).length ?? 0,
    [analysis],
  );
  const versionCount = useMemo(
    () =>
      analysis
        ?.summaries()
        .reduce(
          (count, p) => count + p.versions.filter((v) => v !== null).length,
          0,
        ) ?? 0,
    [analysis],
  );
  const details = useMemo(() => {
    if (!active || !analysis) return [];
    return active.matchingVersions
      .filter((v) => versionFilter === undefined || v === versionFilter)
      .map((version) => {
        const occurrences = active.matching.filter(
          (n) => n.version === version,
        );
        const consumers = new Map<
          string,
          { node: Occurrence; ranges: Set<string> }
        >();
        const paths: DependencyPath[] = [],
          seen = new Set<string>();
        let limited = false;
        for (const occurrence of occurrences) {
          const batch = analysis.paths(occurrence, 150, consumerQ, directOnly);
          limited ||= batch.limited;
          for (const path of batch.paths) {
            if (
              consumerQ.trim() &&
              !path.nodes
                .slice(1, directOnly ? 2 : undefined)
                .some(
                  (n) =>
                    n.name
                      .toLowerCase()
                      .includes(consumerQ.trim().toLowerCase()) ||
                    n.alias
                      ?.toLowerCase()
                      .includes(consumerQ.trim().toLowerCase()),
                )
            )
              continue;
            const key = JSON.stringify([
              path.nodes.map((n) => [
                n.name,
                n.version,
                n.alias,
                n.dependencyType,
              ]),
              path.ranges,
              path.markers,
            ]);
            if (seen.has(key)) continue;
            if (paths.length >= 150) {
              limited = true;
              break;
            }
            seen.add(key);
            paths.push(path);
          }
          if (paths.length >= 150) {
            limited = true;
            break;
          }
        }
        for (const path of paths) {
          const node = path.nodes[1];
          if (!node) continue;
          const key = `${node.name}@${node.version}`;
          const item = consumers.get(key) ?? {
            node,
            ranges: new Set<string>(),
          };
          item.ranges.add(path.ranges[0] ?? "Not supplied");
          consumers.set(key, item);
        }
        return {
          version,
          consumers: [...consumers.values()].sort((a, b) =>
            a.node.name.localeCompare(b.node.name),
          ),
          paths,
          limited,
          occurrenceCount: occurrences.length,
        };
      });
  }, [active, analysis, versionFilter, consumerQ, directOnly]);
  const dirty = parsed && (input !== source.input || format !== source.format);
  function analyze(text = input, selectedFormat = format) {
    const next = parseInput(text, selectedFormat);
    setAnalysisRevision((previous) => previous + 1);
    setParsed(next);
    setSource({ input: text, format: selectedFormat });
    setSelected(null);
    setVersionFilter(undefined);
    setStatus(`${next.occurrences.length} package occurrences analyzed.`);
    if (next.occurrences.length) setInputOpen(false);
  }
  function loadSample(key: keyof typeof samples) {
    const sample = samples[key];
    setInput(sample.text);
    setFormat(sample.format);
    setPackageQuery("");
    setConsumerQuery("");
    setDuplicatesOnly(false);
    setDirectOnly(false);
    analyze(sample.text, sample.format);
    setSelected("@acme/core");
  }
  function clear() {
    setSaveFailed(!writeSession(emptySession()));
    setInput("");
    setFormat("auto");
    setParsed(null);
    setSource({ input: "", format: "auto" });
    setInputOpen(true);
    setSelected(null);
    setVersionFilter(undefined);
    setPackageQuery("");
    setConsumerQuery("");
    setDirectOnly(false);
    setDuplicatesOnly(false);
    setStatus("Input and results cleared.");
  }
  function exportJson() {
    if (!parsed) return;
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            { schemaVersion: 1, scope: "Supplied output only", ...parsed },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "dependencies.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("JSON download requested.");
  }
  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Dependency Inspector home">
          <span className="brand-icon">
            <Icon name="branch" size={21} />
          </span>
          <span>
            Dependency Inspector<span className="brand-tag">LOCAL TOOL</span>
          </span>
        </a>
        <div className="header-actions">
          <span className="privacy">
            <Icon name="shield" size={15} /> Runs in your browser
          </span>
          <ThemeToggle />
        </div>
      </header>
      <main>
        <section className="intro">
          <div className="eyebrow">A LITTLE CLARITY FOR YOUR DEPENDENCIES</div>
          <h1>
            Untangle your dependency tree<span>.</span>
          </h1>
          <p>Find the version. Follow the consumer. Get on with your update.</p>
        </section>
        <section className="input-panel panel" aria-labelledby="input-title">
          <div className="input-heading">
            <button
              className="input-toggle"
              aria-expanded={inputOpen}
              aria-controls="input-content"
              onClick={() => setInputOpen(!inputOpen)}
            >
              <span className="step-number">01</span>
              <span id="input-title">Dependency output</span>
              <span className={`chevron ${inputOpen ? "open" : ""}`}>
                <Icon name="chevron" size={15} />
              </span>
            </button>
            <div className="input-actions">
              {parsed && (
                <span className="format-badge">
                  {dirty ? "Unanalyzed changes" : formatNames[parsed.format]}
                </span>
              )}
              {input && (
                <button className="text-button" onClick={clear}>
                  Clear all
                </button>
              )}
            </div>
          </div>
          {inputOpen && (
            <div id="input-content">
              <div className="editor-toolbar">
                <label className="sr-only" htmlFor="format">
                  Input format
                </label>
                <select
                  id="format"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as Format)}
                >
                  {Object.entries(formatNames).map(([value, text]) => (
                    <option value={value} key={value}>
                      {text}
                    </option>
                  ))}
                </select>
                <span>Already have output? Paste it below.</span>
              </div>
              <label className="sr-only" htmlFor="dependency-input">
                Dependency output
              </label>
              <textarea
                id="dependency-input"
                spellCheck={false}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  "Paste bun why or pnpm why output here…\n\n@acme/core@3.4.0\n  └─ @acme/client@5.2.0 (requires ^3.3.0)\n     └─ my-app@1.0.0 (requires ^5.2.0)"
                }
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") analyze();
                }}
              />
              <div className="input-footer">
                <div className="sample-actions">
                  <span>Try an example</span>
                  {Object.entries(samples).map(([key, sample]) => (
                    <button
                      key={key}
                      onClick={() => loadSample(key as keyof typeof samples)}
                    >
                      {sample.label}
                      <span>↗</span>
                    </button>
                  ))}
                </div>
                <button
                  className="primary-button"
                  onClick={() => analyze()}
                  disabled={!input.trim()}
                >
                  Analyze dependencies
                  <Icon name="arrow" size={16} />
                </button>
              </div>
            </div>
          )}
        </section>
        <p className="session-note" role="status">{saveFailed ? "Couldn’t save the latest changes on this device. Keep this page open to retain them." : "Saved on this device · Clear all forgets your pasted output and filters."}</p>
        {dirty && (
          <div className="notice">
            The results below use the previous input.{" "}
            <button onClick={() => analyze()}>Analyze changes →</button>
          </div>
        )}
        {parsed && parsed.diagnostics.length > 0 && (
          <details
            className="diagnostics"
            open={parsed.occurrences.length === 0}
          >
            <summary>
              {parsed.diagnostics.some((d) => d.level === "error")
                ? "Input needs attention"
                : "Some input needs a closer look"}
              <span>
                {parsed.diagnostics.length} notice
                {parsed.diagnostics.length !== 1 ? "s" : ""}
              </span>
            </summary>
            <ul>
              {parsed.diagnostics.slice(0, 100).map((d, i) => (
                <li key={i}>
                  {d.line && <strong>Line {d.line}: </strong>}
                  {d.message}
                </li>
              ))}
            </ul>
            {parsed.diagnostics.length > 100 && (
              <p>
                Showing the first 100 notices. Export JSON for the complete
                diagnostics.
              </p>
            )}
          </details>
        )}
        {analysis && parsed && parsed.occurrences.length > 0 ? (
          <>
            <section className="results-heading">
              <div>
                <div className="eyebrow">YOUR DEPENDENCIES, AT A GLANCE</div>
                <h2>Less noise. More answers.</h2>
              </div>
              <button className="secondary-button" onClick={exportJson}>
                <Icon name="download" size={15} />
                Export JSON
              </button>
            </section>
            <section className="stats" aria-label="Input statistics">
              <div>
                <span>Packages observed</span>
                <strong>
                  {analysis.packages.size}
                  <small>unique names</small>
                </strong>
              </div>
              <div>
                <span>Resolved versions</span>
                <strong>
                  {versionCount}
                  <small>across all packages</small>
                </strong>
              </div>
              <div className={duplicates ? "duplicate-stat" : ""}>
                <span>Multiple versions</span>
                <strong>
                  {duplicates}
                  <small>package{duplicates !== 1 ? "s" : ""} to review</small>
                </strong>
              </div>
              <div>
                <span>Data scope</span>
                <strong className="scope-value">
                  Pasted output<small>Only what you supplied</small>
                </strong>
              </div>
            </section>
            <section className="workspace panel">
              <div className="filterbar">
                <label className="search-field">
                  <Icon name="search" size={17} />
                  <input
                    aria-label="Filter by package"
                    placeholder="Filter by package…"
                    value={packageQuery}
                    onChange={(e) => {
                      setPackageQuery(e.target.value);
                      setVersionFilter(undefined);
                    }}
                  />
                  {packageQuery && (
                    <button
                      aria-label="Clear package filter"
                      onClick={() => setPackageQuery("")}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  )}
                </label>
                <label className="search-field consumer-search">
                  <span className="filter-prefix">Used by</span>
                  <input
                    aria-label="Used by"
                    placeholder="Any consumer package…"
                    value={consumerQuery}
                    onChange={(e) => {
                      setConsumerQuery(e.target.value);
                      setVersionFilter(undefined);
                    }}
                  />
                  {consumerQuery && (
                    <button
                      aria-label="Clear consumer filter"
                      onClick={() => setConsumerQuery("")}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  )}
                </label>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={directOnly}
                    onChange={(e) => {
                      setDirectOnly(e.target.checked);
                      setVersionFilter(undefined);
                    }}
                  />
                  Direct only
                </label>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={duplicatesOnly}
                    onChange={(e) => {
                      setDuplicatesOnly(e.target.checked);
                      setVersionFilter(undefined);
                    }}
                  />
                  Multiple versions only
                </label>
              </div>
              <div className="workspace-body">
                <aside className="package-list" aria-label="Packages">
                  <div className="list-heading">
                    <span>PACKAGE</span>
                    <span>{summaries.length} found</span>
                  </div>
                  <div className="package-buttons">
                    {summaries.map((pkg) => (
                      <button
                        className={`package-button ${active?.name === pkg.name ? "active" : ""}`}
                        key={pkg.name}
                        onClick={() => {
                          setSelected(pkg.name);
                          setVersionFilter(undefined);
                        }}
                        aria-pressed={active?.name === pkg.name}
                      >
                        <div className="package-name">
                          <Icon name="box" size={16} />
                          <strong>{pkg.name}</strong>
                        </div>
                        <div className="package-meta">
                          <span>
                            {pkg.matchingVersions.length} of{" "}
                            {pkg.versions.length} version
                            {pkg.versions.length !== 1 ? "s" : ""}
                          </span>
                          {pkg.versions.filter((v) => v !== null).length >
                            1 && (
                            <span className="duplicate-badge">Duplicates</span>
                          )}
                        </div>
                        <div className="mini-versions">
                          {pkg.matchingVersions.slice(0, 3).map((v) => (
                            <code key={v ?? "unknown"}>{versionLabel(v)}</code>
                          ))}
                          {pkg.matchingVersions.length > 3 && (
                            <small>+{pkg.matchingVersions.length - 3}</small>
                          )}
                        </div>
                      </button>
                    ))}
                    {summaries.length === 0 && (
                      <p className="list-empty">
                        No packages match these filters.
                      </p>
                    )}
                  </div>
                </aside>
                <section
                  className="package-detail"
                  aria-label="Package details"
                >
                  {active ? (
                    <>
                      <div className="detail-header">
                        <span className="eyebrow">PACKAGE DETAILS</span>
                        <h2>{active.name}</h2>
                        <p>
                          {active.matchingVersions.length} of{" "}
                          {active.versions.length} observed versions match your
                          filters.
                        </p>
                      </div>
                      <div
                        className="version-tabs"
                        aria-label="Filter by resolved version"
                      >
                        <button
                          aria-pressed={versionFilter === undefined}
                          className={
                            versionFilter === undefined ? "selected" : ""
                          }
                          onClick={() => setVersionFilter(undefined)}
                        >
                          All versions{" "}
                          <span>{active.matchingVersions.length}</span>
                        </button>
                        {active.matchingVersions.map((v) => (
                          <button
                            key={v ?? "unknown"}
                            className={versionFilter === v ? "selected" : ""}
                            aria-pressed={versionFilter === v}
                            onClick={() => setVersionFilter(v)}
                          >
                            {versionLabel(v)}
                          </button>
                        ))}
                      </div>
                      <CompatibilityPanel
                        key={`${active.name}:${analysisRevision}`}
                        dependency={active.name}
                        parsed={parsed}
                      />
                      {details.map((detail) => (
                        <article
                          className="version-card"
                          key={detail.version ?? "unknown"}
                        >
                          <div className="version-header">
                            <div>
                              <span className="version-dot" />
                              <h3>{versionLabel(detail.version)}</h3>
                              <span className="version-caption">
                                resolved version
                              </span>
                            </div>
                            <span className="occurrence-count">
                              {detail.occurrenceCount} occurrence
                              {detail.occurrenceCount !== 1 ? "s" : ""}
                            </span>
                          </div>
                          <div className="consumer-section">
                            <h4>
                              DIRECT CONSUMERS{" "}
                              <span>{detail.consumers.length}</span>
                            </h4>
                            {detail.consumers.length ? (
                              <div className="consumer-table">
                                <div className="consumer-table-head">
                                  <span>Package / version</span>
                                  <span>Declared range</span>
                                </div>
                                {detail.consumers.map(({ node, ranges }) => (
                                  <div
                                    className="consumer-row"
                                    key={`${node.name}@${node.version}`}
                                  >
                                    <div>
                                      <span>{node.name}</span>
                                      <code>{versionLabel(node.version)}</code>
                                      {node.alias && (
                                        <small>alias: {node.alias}</small>
                                      )}
                                    </div>
                                    <div>
                                      {[...ranges].map((range) => (
                                        <code
                                          className={
                                            range === "Not supplied"
                                              ? "muted"
                                              : "range"
                                          }
                                          key={range}
                                        >
                                          {range}
                                        </code>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p className="muted">
                                No consumer relationship supplied for this
                                occurrence.
                              </p>
                            )}
                          </div>
                          <div className="paths-section">
                            <h4>
                              DEPENDENCY PATHS{" "}
                              <span>
                                {detail.paths.length}
                                {detail.limited ? "+" : ""}
                              </span>
                            </h4>
                            <p className="section-hint">
                              Consumer → dependency. Expand a path for versions
                              and ranges.
                            </p>
                            {detail.paths.map((path, i) => (
                              <PathRow key={i} path={path} query={consumerQ} />
                            ))}
                            {detail.limited && (
                              <p className="path-note">
                                Showing up to 150 paths per version. Narrow your
                                query or paste a smaller tree to inspect more.
                              </p>
                            )}
                          </div>
                        </article>
                      ))}
                      {details.length === 0 && (
                        <div className="empty-detail">
                          <h3>No versions match</h3>
                          <button
                            className="text-button"
                            onClick={() => setVersionFilter(undefined)}
                          >
                            Show all matching versions
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="empty-detail">
                      <Icon name="search" size={28} />
                      <h3>No matching dependencies</h3>
                      <p>Try a broader package or consumer name.</p>
                      <button
                        className="secondary-button"
                        onClick={() => {
                          setPackageQuery("");
                          setConsumerQuery("");
                          setDirectOnly(false);
                          setDuplicatesOnly(false);
                        }}
                      >
                        Reset filters
                      </button>
                    </div>
                  )}
                </section>
              </div>
            </section>
            <p className="scope-note">
              <Icon name="shield" size={14} /> Results describe this paste, not
              your entire installation. “Duplicates” means multiple observed
              resolved versions.
            </p>
          </>
        ) : (
          <section className="empty-state">
            <div className="empty-icon">
              <Icon name="branch" size={30} />
            </div>
            <h2>Your next dependency update, untangled.</h2>
            <p>
              Paste a tree above or try an example to see
              <br />
              versions, consumers, and the paths between them.
            </p>
            <div className="command-hints">
              <code>bun why &lt;package&gt;</code>
              <span>or</span>
              <code>pnpm why &lt;package&gt; --json</code>
            </div>
          </section>
        )}
        <div className="sr-only" role="status" aria-live="polite">
          {status}
        </div>
      </main>
      <footer>
        <span>
          Dependency Inspector<span className="footer-dot">·</span>Built for the
          maintenance days.
        </span>
        <span>No tree uploads. Registry checks on request.</span>
      </footer>
    </div>
  );
}
