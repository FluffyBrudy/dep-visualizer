import type { Format } from "./model";

export const sessionKey = "dep-visualizer-session";
const formats: Format[] = ["auto", "bun", "pnpm-reverse", "pnpm-forward", "pnpm-json"];
export interface InspectorSession {
  schemaVersion: 1;
  input: string;
  format: Format;
  source: { input: string; format: Format } | null;
  inputOpen: boolean;
  packageQuery: string;
  consumerQuery: string;
  directOnly: boolean;
  duplicatesOnly: boolean;
  selected: string | null;
  versionFilter?: string | null;
}
export const emptySession = (): InspectorSession => ({
  schemaVersion: 1, input: "", format: "auto", source: null, inputOpen: true,
  packageQuery: "", consumerQuery: "", directOnly: false, duplicatesOnly: false,
  selected: null,
});
type SessionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function readSession(storage?: SessionStorage): InspectorSession {
  try {
    const value = JSON.parse((storage ?? localStorage).getItem(sessionKey) ?? "null");
    if (!value || value.schemaVersion !== 1 || typeof value.input !== "string" ||
        !formats.includes(value.format) ||
        !["inputOpen", "directOnly", "duplicatesOnly"].every(key => typeof value[key] === "boolean") ||
        !["packageQuery", "consumerQuery"].every(key => typeof value[key] === "string") ||
        !(value.selected === null || typeof value.selected === "string") ||
        !(value.versionFilter === undefined || value.versionFilter === null || typeof value.versionFilter === "string") ||
        !(value.source === null || (typeof value.source?.input === "string" && formats.includes(value.source.format)))) return emptySession();
    return value as InspectorSession;
  } catch { return emptySession(); }
}
export function writeSession(value: InspectorSession, storage?: SessionStorage): boolean {
  try {
    const target = storage ?? localStorage;
    if (!value.input && !value.source && !value.packageQuery && !value.consumerQuery &&
        !value.directOnly && !value.duplicatesOnly && !value.selected && value.format === "auto" && value.versionFilter === undefined)
      target.removeItem(sessionKey);
    else target.setItem(sessionKey, JSON.stringify(value));
    return true;
  } catch { return false; }
}
