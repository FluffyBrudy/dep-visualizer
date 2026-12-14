import type { RegistryLookup } from "./registry";
// Shared by initial checks and individual retries so their total stays bounded.
export function limitLookup(lookup: RegistryLookup, limit = 4): RegistryLookup {
  let active = 0;
  const queue: {
    start: () => void;
    signal?: AbortSignal;
    abort: () => void;
  }[] = [];
  const pump = () => {
    while (active < limit && queue.length) {
      const next = queue.shift()!;
      next.signal?.removeEventListener("abort", next.abort);
      if (next.signal?.aborted) {
        next.abort();
        continue;
      }
      active++;
      next.start();
    }
  };
  return (name, signal, options) =>
    new Promise((resolve, reject) => {
      const entry = {
        signal,
        start: () => {
          Promise.resolve()
            .then(() => {
              signal?.throwIfAborted();
              return lookup(name, signal, options);
            })
            .then(resolve, reject)
            .finally(() => {
              active--;
              pump();
            });
        },
        abort: () => {
          const index = queue.indexOf(entry);
          if (index >= 0) queue.splice(index, 1);
          reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
        },
      };
      if (signal?.aborted) {
        entry.abort();
        return;
      }
      signal?.addEventListener("abort", entry.abort, { once: true });
      queue.push(entry);
      pump();
    });
}
