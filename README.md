# Dependency Inspector

A small browser app for understanding pasted Bun and pnpm dependency trees. Pasted trees, analyzed input, filters, package/version selection, and theme preference are saved in this browser’s local storage on this device. No tree uploads or analytics. Optional npm lookups run only on request and send the selected dependency name and the consumer names you check to the public npm registry.

## Run locally

Requires Bun and a current browser.

```sh
bun install
bun run dev
```

Open the local address printed by Vite (normally http://127.0.0.1:5173).

```sh
bun test              # Parser and analysis tests
bun run typecheck     # TypeScript check
bun run build         # Production files in dist/
bun run preview       # Serve the production build locally
```

## Use

1. Run `bun why <package>` or `pnpm why <package>` in your project, then paste the output. `pnpm why <package> --json` is also supported.
2. Click **Analyze dependencies** (or press Command/Ctrl + Enter in the editor).
3. Search by package; use **Used by** to find direct or transitive consumers. Enable **Direct only** for immediate consumers.
4. Select a package and version. Expand a path to inspect versions, declared ranges, and source references. Paths read from consumer to dependency.
5. Export the normalized input as JSON if needed. Refresh restores your pasted text, analyzed results, filters, and selection, including edits not yet analyzed. Clear all removes the saved session along with input, filters, and results. Storage is per browser and site address; private browsing or clearing site data may discard it. If storage is blocked or full, the app warns that changes could not be saved.

The source panel can be reopened at any time. Edits are applied only when analyzed again. Built-in examples use fictional packages.

## Upgrade compatibility

Select a package and use **Will my consumers allow it?** above its version details.

1. Enter an exact target version, or click **Load published versions** to load npm releases. This sends only the selected dependency name to `https://registry.npmjs.org`.
2. Consumer names are selected by default. Uncheck private names before running the npm check; recognized local/workspace roots are excluded automatically.
3. Click **Check via npm**. This validates that the target is published and fetches only the checked parent packages. Cards appear immediately and update independently as responses arrive. Each row shows whether its current declaration allows the target, the smallest newer supporting parent release, and the newest supporting parent upgrade.
4. Selected consumers load automatically in the background, with at most four requests in flight across automatic lookups and retries. A failed card shows **Retry lookup for <package>**. Retry fetches fresh metadata for that package only, bypasses memory/browser caches, and keeps existing cards, recommendations, links, and positions in place. Loading and successful cards do not show manual lookup buttons. A successful but inconclusive lookup stays **Unknown support** without retry loops.
5. Use **Check pasted ranges offline** for no network requests. Missing ranges remain unknown, target publication is not verified, and parent upgrade recommendations are not fetched.

Compatibility result names and proposed parent versions link to npmgraph in a new tab. Each graph starts at that exact consumer release and selects the inspected dependency by name with `tab=none`. Name-based selection focuses all resolved versions even when npmgraph chooses a different patch from your target. These graphs resolve from public registry metadata and can differ from your lockfile; local/workspace or unknown-version consumers are not linked. No npmgraph request runs until a link is clicked.

Compatibility checks cover **all direct consumer declarations for the selected package in the paste**, regardless of the package/consumer list filters or selected installed version. Rows with different pasted declarations stay separate. They do not reconstruct missing branches. To assess further ancestors, select the proposed parent and check its consumers separately; this is not a cascading resolver or an automatic updater.

Pasted ranges take precedence over published current-parent ranges, which may differ due to local overrides. Registry manifests fill missing ranges. Regular, optional and peer declarations are considered; optional dependencies override regular declarations of the same name. Alias targets must still reference the selected dependency. Unsupported tags, Git/file/workspace specs remain unknown. Missing/unpublished parents and per-package network failures do not erase other results.

Recommendations consider only parent versions greater than the observed version, exclude deprecated releases, and exclude prereleases unless enabled. A release that removes the dependency is not counted as support. Major upgrades are flagged and declared Node engine requirements are shown. Allowing the declared range does not guarantee runtime, TypeScript, other peer, platform, or project compatibility. Lockfiles, overrides, and ancestor constraints can still require additional work.

Registry requests omit credentials and referrers, have a 25-second timeout, and use abbreviated installation metadata. Consumer lookups run with at most four concurrent requests and group requests by package name. Successful responses are cached in memory for five minutes within the active panel. Switching packages or reanalyzing clears panel results and cancels active requests. Changing targets, prerelease settings, or lookup selections cancels active and queued work and clears results from the old context. Late responses are ignored. Offline checks remain fully offline. No package files are changed.

## Supported input

- Bun `why` reverse trees, including declared ranges, scoped names, workspace versions, dependency types, and branch markers.
- Current pnpm reverse trees and `dependents` JSON arrays.
- Older pnpm forward trees with dependency sections and project headers, and dependency-map JSON.
- ANSI colors, CRLF, common CLI headers, aliases, deduplication and circular markers.

Auto detection recognizes JSON and legacy pnpm dependency sections. A bare text tree without distinguishing annotations is assumed to be reverse; a notice asks you to verify. Choose the explicit format when needed. JSON direction comes from its structure.

Use ordinary tree output rather than `--parseable`, `--ranges`, custom name formatters, or wrapped/truncated terminal copies. Unrecognized content is reported. Missing declared ranges are shown as **Not supplied**; they are never inferred from resolved versions.

**Duplicates** means multiple distinct observed version identifiers for a package, excluding unknown versions. Repeated occurrences and peer instances with the same resolved version do not count as extra versions. All counts describe the pasted output, not the complete installation. Depth-limited output may omit branches without a detectable marker, especially in pnpm. Deduplicated branches are retained without reconstructing omitted consumers.

The parser caps input at 10 MB and 50,000 occurrences. JSON depth is capped at 500. Detail rendering shows at most 150 paths per version, with a notice when limited. Narrow large queries using package/consumer filters or paste more focused output. Semver releases sort descending; other version identifiers remain visible.

## Structure

`src/parser.ts` normalizes input into occurrence records and directed consumer-to-dependency edges. `src/analysis.ts` queries those occurrence IDs; equal names and versions are grouped for presentation without merging their branches. `src/compatibility.ts` evaluates declared ranges and parent releases, `src/registry.ts` handles reviewed registry requests, and `src/CompatibilityPanel.tsx` renders upgrade checks. `src/App.tsx` renders the inspector. JSON export includes the occurrence source, relationships, markers and diagnostics with schema version 1.

## Browser verification

Checked in a real browser: paste and keyboard analysis, combined package/consumer filters, direct-only results, expanded paths with ranges and source references, stale input notices, example loading, reset, and JSON download initiation. Checked the layout at desktop and a 393 px phone viewport. The save dialog was canceled during the export check.

To repeat: load the Bun example, filter `@acme/core`, enter `studio-app` under **Used by**, toggle **Direct only**, expand a path, edit the original input, and analyze again. Use **Export JSON** to download the original normalized analysis; filters do not alter the export.

The compatibility panel was also verified against live public npm metadata for `minimatch` and `glob`: offline supported/blocked results, selected-consumer lookups, smallest/newest parent recommendations, major-upgrade flags, target publication errors, published-version loading, and clearing old results after target changes and reanalysis. Its layout was checked at a 393 px viewport without horizontal page overflow; the browser reported no console errors. The isolated test tab was closed afterward.

The automatic-lookup flow is covered by deterministic session tests for progressive updates, grouping, exclusions, cancellation, stale responses, concurrency, and per-package retry. The controlled browser fixture at `/tests/fixtures/lookup-preview.html` (development server only) simulates delays and failures without network calls. It includes explicit response controls for measuring card positions and verifying keyboard focus through a retry. Start with target `2.0.0`, click **Check via npm**, then use **Fail parent-a** and **Resolve parent-b**, retry the failed card, and finish with **Resolve parent-a**.

## Appearance

Use the explicit **Dark mode / Light mode** button in the header for a soft slate dark theme with muted blue accents. On first use it follows your system appearance; an explicit choice is saved locally and restored before the app renders. When local storage is unavailable, the switch still works for the current page. Dependency input and filters are saved locally. Registry lookup results are not persisted, and restoring a session never starts npm requests.
