// Browser-only test fixture. Controlled failures and delays; no network requests.
import { useCallback, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CompatibilityPanel } from "../../src/CompatibilityPanel";
import { parseInput } from "../../src/parser";
import type { PackageMetadata } from "../../src/compatibility";
import type { RegistryLookup } from "../../src/registry";
import "../../src/styles.css";
const parsed = parseInput(
  "core@1.0.0\n├─ parent-a@1.0.0\n└─ parent-b@1.0.0",
  "bun",
);
const metadata = (name: string): PackageMetadata => ({
  name,
  "dist-tags": { latest: "2.0.0" },
  versions: {
    "1.0.0": { version: "1.0.0", dependencies: { core: "^1" } },
    "2.0.0": {
      version: "2.0.0",
      dependencies: { core: "^2" },
      engines: { node: ">=18" },
    },
  },
});
function Preview() {
  const pending = useRef(
    new Map<
      string,
      { resolve: (data: PackageMetadata) => void; reject: (e: Error) => void }
    >(),
  );
  const [calls, setCalls] = useState<string[]>([]);
  const lookup = useCallback<RegistryLookup>((name, signal, options) => {
    setCalls((previous) => [
      ...previous,
      `${name}${options?.forceRefresh ? " (fresh)" : ""}`,
    ]);
    if (name === "core") return Promise.resolve(metadata(name));
    return new Promise((resolve, reject) => {
      pending.current.set(name, { resolve, reject });
      signal?.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      );
    });
  }, []);
  return (
    <>
      <div
        style={{
          position: "sticky",
          top: 0,
          zIndex: 5,
          padding: 12,
          background: "#fff",
          borderBottom: "1px solid #ddd",
          height: 120,
          overflow: "auto",
        }}
      >
        <strong>Controlled browser regression</strong>
        <div
          style={{ display: "flex", gap: 8, margin: "8px 0", flexWrap: "wrap" }}
        >
          <button
            onMouseDown={(event) => event.preventDefault()}
            onClick={() =>
              pending.current
                .get("parent-a")
                ?.reject(new Error("Controlled network failure"))
            }
          >
            Fail parent-a
          </button>
          <button
            onMouseDown={(event) => event.preventDefault()}
            onClick={() =>
              pending.current.get("parent-a")?.resolve(metadata("parent-a"))
            }
          >
            Resolve parent-a
          </button>
          <button
            onMouseDown={(event) => event.preventDefault()}
            onClick={() =>
              pending.current.get("parent-b")?.resolve(metadata("parent-b"))
            }
          >
            Resolve parent-b
          </button>
        </div>
        <output aria-label="Request log">{calls.join(", ")}</output>
      </div>
      <main style={{ maxWidth: 850, padding: 20 }}>
        <CompatibilityPanel
          parsed={parsed}
          dependency="core"
          registryLookup={lookup}
        />
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
