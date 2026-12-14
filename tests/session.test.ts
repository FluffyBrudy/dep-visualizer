import { describe, expect, test } from "bun:test";
import { emptySession, readSession, sessionKey, writeSession } from "../src/session";
import { parseInput } from "../src/parser";
function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
}
describe("local inspector session", () => {
  test("restores filters and selection while keeping draft edits separate from analyzed output", () => {
    const storage = memoryStorage();
    const source = { input: "dompurify@3.4.13\n└─┬ jspdf@4.2.1\n  └── demo-workspace@0.0.0 (dependencies)\nFound 1 version of dompurify", format: "pnpm-reverse" as const };
    const session = { ...emptySession(), input: "draft not yet analyzed", source,
      packageQuery: "DOM", consumerQuery: "jsPDF", directOnly: true, duplicatesOnly: true,
      selected: "dompurify", versionFilter: "3.4.13", inputOpen: false };
    expect(writeSession(session, storage)).toBe(true);
    expect(readSession(storage)).toEqual(session);
    expect(parseInput(readSession(storage).source!.input, source.format).occurrences.map(n => n.name)).toContain("jspdf");
  });
  test("keeps unknown-version filtering distinct from all versions", () => {
    const storage = memoryStorage();
    writeSession({ ...emptySession(), input: "test", versionFilter: null }, storage);
    expect(readSession(storage).versionFilter).toBeNull();
    writeSession({ ...emptySession(), input: "test" }, storage);
    expect(readSession(storage).versionFilter).toBeUndefined();
  });
  test("clear removes saved data", () => {
    const storage = memoryStorage();
    writeSession({ ...emptySession(), input: "private text" }, storage);
    expect(writeSession(emptySession(), storage)).toBe(true);
    expect(storage.getItem(sessionKey)).toBeNull();
  });
  test("invalid, malformed and future schemas restore safe defaults", () => {
    const storage = memoryStorage();
    for (const value of ["{", "null", '{"schemaVersion":2}', JSON.stringify({ ...emptySession(), source: { input: 3, format: "auto" } }), JSON.stringify({ ...emptySession(), directOnly: "yes" })]) {
      storage.setItem(sessionKey, value);
      expect(readSession(storage)).toEqual(emptySession());
    }
  });
  test("blocked or full storage leaves the app usable and reports failed saves", () => {
    const blocked = { getItem() { throw Error("blocked"); }, setItem() { throw Error("quota"); }, removeItem() { throw Error("blocked"); } };
    expect(readSession(blocked)).toEqual(emptySession());
    expect(writeSession({ ...emptySession(), input: "test" }, blocked)).toBe(false);
    expect(writeSession(emptySession(), blocked)).toBe(false);
  });
});
