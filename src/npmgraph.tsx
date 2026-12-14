import type { ReactNode } from "react";
import { valid } from "semver";
export function npmgraphUrl(
  name: string,
  version: string | null,
  dependency: string,
): string | null {
  if (!version || !valid(version)) return null;
  const url = new URL("https://npmgraph.js.org/");
  url.searchParams.set("q", `${name}@${version}`);
  // Registry resolution can choose a different patch than the checked target.
  // Selecting by name keeps the dependency focused across its resolved versions.
  url.hash = new URLSearchParams({
    select: `name:${dependency}`,
    tab: "none",
  }).toString();
  return url.toString();
}
export function NpmgraphLink({
  name,
  version,
  dependency,
  children,
  local = false,
}: {
  name: string;
  version: string | null;
  dependency: string;
  children: ReactNode;
  local?: boolean;
}) {
  const href = local ? null : npmgraphUrl(name, version, dependency);
  return href ? (
    <a
      className="npmgraph-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`Open ${name}@${version} on npmgraph, focused on ${dependency}. Graph uses registry-resolved versions.`}
    >
      {children}
      <span aria-hidden="true" className="npmgraph-arrow">
        ↗
      </span>
    </a>
  ) : (
    <>{children}</>
  );
}
