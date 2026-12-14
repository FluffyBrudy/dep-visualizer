import { useRef } from "react";
import { resultPresentation } from "./compatibility";
import type { ConsumerResult, Release } from "./compatibility";
import type { RequestState } from "./checkConsumers";
import { consumerKey } from "./checkConsumers";
import { NpmgraphLink } from "./npmgraph";
function Candidate({
  release,
  unavailable,
  name,
  dependency,
}: {
  release?: Release;
  unavailable: boolean;
  name: string;
  dependency: string;
}) {
  if (!release)
    return (
      <span className="muted">
        {unavailable ? "Not checked" : "None found"}
      </span>
    );
  return (
    <div className="release-candidate">
      <NpmgraphLink
        name={name}
        version={release.version}
        dependency={dependency}
      >
        <code>{release.version}</code>
      </NpmgraphLink>
      {release.majorUpgrade && (
        <span className="duplicate-badge">Major upgrade</span>
      )}
      <small>
        {release.constraints.map((c) => `${c.field}: ${c.range}`).join(" · ")}
      </small>
      {release.engines?.node && <small>Node {release.engines.node}</small>}
    </div>
  );
}
export function ConsumerCard({
  row,
  dependency,
  request,
  onRetry,
}: {
  row: ConsumerResult;
  dependency: string;
  request?: RequestState;
  onRetry: (name: string) => void;
}) {
  const actionSlot = useRef<HTMLDivElement>(null);
  const pending = request === "queued" || request === "loading";
  const view = resultPresentation(row);
  const message =
    request === "queued"
      ? "Queued for npm lookup."
      : request === "loading"
        ? "Checking npm… Existing data stays visible while updating."
        : request === "failed"
          ? `Lookup failed: ${row.lookupError ?? "Try again."}`
          : (view.explanation ?? row.note ?? "");
  return (
    <article
      className="compat-consumer stable-consumer"
      data-consumer-key={consumerKey(row.consumer)}
      aria-busy={pending}
    >
      <div className="compat-consumer-heading">
        <div>
          <NpmgraphLink
            name={row.consumer.name}
            version={row.consumer.version}
            dependency={dependency}
            local={row.consumer.local}
          >
            <strong>{row.consumer.name}</strong>{" "}
            <code>{row.consumer.version ?? "unknown version"}</code>
          </NpmgraphLink>
          {row.consumer.local && (
            <span className="format-badge">Local / workspace</span>
          )}
        </div>
        <span className={`compat-status status-${row.status}`}>
          {pending && row.status === "unknown"
            ? request === "queued"
              ? "Queued"
              : "Checking…"
            : view.label}
        </span>
      </div>
      <div
        className="consumer-request-slot"
        ref={actionSlot}
        tabIndex={-1}
        aria-label={`Lookup status for ${row.consumer.name}`}
      >
        <p
          className={`compat-note consumer-request-message ${request === "failed" ? "compat-error" : ""}`}
          role="status"
        >
          {message}
        </p>
        {request === "failed" && (
          <button
            className="secondary-button consumer-retry"
            onClick={() => {
              actionSlot.current?.focus({ preventScroll: true });
              onRetry(row.consumer.name);
            }}
          >
            Retry lookup for {row.consumer.name}
          </button>
        )}
      </div>
      <p className="compat-current">
        Currently uses{" "}
        {row.consumer.installedVersions.map((v) => v ?? "unknown").join(", ")}
        {row.consumer.dependencyKey !== dependency &&
          ` · alias: ${row.consumer.dependencyKey}`}
      </p>
      <div className="compat-ranges">
        {row.constraints.length ? (
          row.constraints.map((c, i) => (
            <span key={i}>
              {c.field}: <code>{c.range}</code>
            </span>
          ))
        ) : (
          <span>
            {pending
              ? "Waiting for declared range…"
              : "No declared range available"}
          </span>
        )}
        <small>
          Source:{" "}
          {row.source === "paste"
            ? "pasted declaration"
            : row.source === "registry"
              ? "published parent manifest"
              : "not available"}
        </small>
      </div>
      {!row.consumer.local && (
        <div className="upgrade-options">
          <div>
            <h4>SMALLEST PARENT UPGRADE</h4>
            {row.status === "supported" ? (
              <span className="status-supported">
                Not needed for this range
              </span>
            ) : (
              <Candidate
                release={row.minimum}
                unavailable={row.lookupState !== "loaded"}
                name={row.consumer.name}
                dependency={dependency}
              />
            )}
          </div>
          <div>
            <h4>NEWEST SUPPORTING UPGRADE</h4>
            <Candidate
              release={row.newest}
              unavailable={row.lookupState !== "loaded"}
              name={row.consumer.name}
              dependency={dependency}
            />
          </div>
        </div>
      )}
    </article>
  );
}
