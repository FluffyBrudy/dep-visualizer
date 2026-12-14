import { rcompare, valid } from "semver";
import type {
  DependencyPath,
  Occurrence,
  PackageSummary,
  ParsedInput,
} from "./model";
export function sortVersions(
  versions: Iterable<string | null>,
): (string | null)[] {
  return [...new Set(versions)].sort((a, b) => {
    if (a === null) return b === null ? 0 : 1;
    if (b === null) return -1;
    const av = valid(a),
      bv = valid(b);
    return av && bv ? rcompare(av, bv) : av ? -1 : bv ? 1 : a.localeCompare(b);
  });
}
export function createAnalysis(parsed: ParsedInput) {
  const byId = new Map(parsed.occurrences.map((n) => [n.id, n]));
  const incoming = new Map<number, { node: Occurrence; requires?: string }[]>();
  for (const edge of parsed.edges) {
    const list = incoming.get(edge.dependencyId) ?? [];
    list.push({ node: byId.get(edge.consumerId)!, requires: edge.requires });
    incoming.set(edge.dependencyId, list);
  }
  const packages = new Map<string, Occurrence[]>();
  for (const node of parsed.occurrences) {
    const list = packages.get(node.name) ?? [];
    list.push(node);
    packages.set(node.name, list);
  }
  function matches(
    node: Occurrence,
    query: string,
    directOnly: boolean,
  ): boolean {
    if (!query.trim()) return true;
    const term = query.trim().toLowerCase(),
      todo = [...(incoming.get(node.id) ?? [])],
      visited = new Set<number>();
    while (todo.length) {
      const current = todo.pop()!.node;
      if (
        current.name.toLowerCase().includes(term) ||
        current.alias?.toLowerCase().includes(term)
      )
        return true;
      if (!directOnly && !visited.has(current.id)) {
        visited.add(current.id);
        todo.push(...(incoming.get(current.id) ?? []));
      }
    }
    return false;
  }
  function summaries(
    packageQuery = "",
    consumerQuery = "",
    directOnly = false,
    duplicatesOnly = false,
  ): PackageSummary[] {
    const term = packageQuery.trim().toLowerCase();
    return [...packages]
      .flatMap(([name, occurrences]) => {
        if (
          !name.toLowerCase().includes(term) &&
          !occurrences.some((n) => n.alias?.toLowerCase().includes(term))
        )
          return [];
        const versions = sortVersions(occurrences.map((n) => n.version));
        if (duplicatesOnly && versions.filter((v) => v !== null).length < 2)
          return [];
        const matching = occurrences.filter((n) =>
          matches(n, consumerQuery, directOnly),
        );
        return matching.length
          ? [
              {
                name,
                occurrences,
                matching,
                versions,
                matchingVersions: sortVersions(matching.map((n) => n.version)),
              },
            ]
          : [];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  // Traverse occurrence IDs only. Global name/version merging would fabricate paths.
  function paths(
    node: Occurrence,
    limit = 150,
    consumerQuery = "",
    directOnly = false,
  ): { paths: DependencyPath[]; limited: boolean } {
    const output: DependencyPath[] = [],
      todo: { ids: number[]; ranges: (string | undefined)[] }[] = [
        { ids: [node.id], ranges: [] },
      ];
    let steps = 0;
    while (todo.length && output.length < limit && steps++ < 20000) {
      const current = todo.pop()!,
        last = current.ids.at(-1)!;
      const parents = (incoming.get(last) ?? []).filter(
        (e) => !current.ids.includes(e.node.id),
      );
      if (!parents.length || current.ids.length >= 500) {
        const nodes = current.ids.map((id) => byId.get(id)!);
        if (
          consumerQuery.trim() &&
          !nodes
            .slice(1, directOnly ? 2 : undefined)
            .some(
              (n) =>
                n.name
                  .toLowerCase()
                  .includes(consumerQuery.trim().toLowerCase()) ||
                n.alias
                  ?.toLowerCase()
                  .includes(consumerQuery.trim().toLowerCase()),
            )
        )
          continue;
        output.push({
          nodes,
          ranges: current.ranges,
          markers: [
            ...new Set(
              nodes
                .flatMap((n) => n.markers)
                .concat(current.ids.length >= 500 ? ["truncated"] : []),
            ),
          ],
        });
      } else
        for (const parent of parents)
          todo.push({
            ids: [...current.ids, parent.node.id],
            ranges: [...current.ranges, parent.requires],
          });
    }
    return { paths: output, limited: todo.length > 0 };
  }
  return { packages, incoming, summaries, paths, matches };
}
