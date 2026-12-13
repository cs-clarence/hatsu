import type { VersionFile } from "@hatsu-js/schema";
import { applyEdits, findNodeAtLocation, modify, parseTree, type ParseError } from "jsonc-parser";
import TOML from "smol-toml";
import YAML from "yaml";

export type ManifestFormat = "json" | "yaml" | "toml" | "xml";

export class ManifestSyncError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ManifestSyncError";
    }
}

const XML_EXTENSIONS = [".xml", ".csproj", ".props", ".targets", ".nuspec"];

export function manifestFormat(filePath: string): ManifestFormat {
    const lower = filePath.toLowerCase();
    if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json";
    if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
    if (lower.endsWith(".toml")) return "toml";
    if (XML_EXTENSIONS.some((ext) => lower.endsWith(ext))) return "xml";
    throw new ManifestSyncError(`unsupported manifest format: ${filePath}`);
}

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

function fieldSegments(filePath: string, field: string): string[] {
    const segments = field.split(".");
    if (segments.some((segment) => segment.length === 0 || FORBIDDEN_SEGMENTS.has(segment))) {
        throw new ManifestSyncError(`${filePath}: invalid manifest field path "${field}"`);
    }
    return segments;
}

function resolveValue(
    filePath: string,
    root: Record<string, unknown>,
    segments: readonly string[],
    field: string,
): string {
    let current: unknown = root;
    for (let i = 0; i < segments.length - 1; i += 1) {
        const segment = segments[i]!;
        if (typeof current !== "object" || current === null || Array.isArray(current)) {
            throw new ManifestSyncError(
                `${filePath} has no object at "${segments.slice(0, i).join(".")}"`,
            );
        }
        current = (current as Record<string, unknown>)[segment];
    }
    if (typeof current !== "object" || current === null || Array.isArray(current)) {
        throw new ManifestSyncError(
            `${filePath} has no object at "${segments.slice(0, -1).join(".")}"`,
        );
    }
    const leaf = (current as Record<string, unknown>)[segments.at(-1)!];
    if (typeof leaf !== "string") {
        throw new ManifestSyncError(`${filePath} has no string ${field} field`);
    }
    return leaf;
}

// --- JSON / JSONC (lossless surgical edit via jsonc-parser) ---

function readJsonVersion(
    filePath: string,
    content: string,
    segments: readonly string[],
    field: string,
): string {
    const errors: ParseError[] = [];
    const tree = parseTree(content, errors, { allowTrailingComma: true });
    if (!tree || errors.length > 0) {
        throw new ManifestSyncError(`cannot parse ${filePath}: invalid JSON/JSONC`);
    }
    const node = findNodeAtLocation(tree, [...segments]);
    if (!node || node.type !== "string" || typeof node.value !== "string") {
        throw new ManifestSyncError(`${filePath} has no string ${field} field`);
    }
    return node.value;
}

function writeJsonVersion(
    filePath: string,
    content: string,
    version: string,
    segments: readonly string[],
    field: string,
): string {
    // Validate the file and confirm the target string field exists before patching.
    readJsonVersion(filePath, content, segments, field);
    const edits = modify(content, [...segments], version, {});
    return applyEdits(content, edits);
}

// --- YAML (lossless Document CST via yaml) ---

function parseYamlDoc(filePath: string, content: string): YAML.Document.Parsed {
    const doc = YAML.parseDocument(content);
    if (doc.errors.length > 0) {
        throw new ManifestSyncError(`cannot parse ${filePath}: ${doc.errors[0]!.message}`);
    }
    return doc;
}

function readYamlVersion(
    filePath: string,
    content: string,
    segments: readonly string[],
    field: string,
): string {
    const doc = parseYamlDoc(filePath, content);
    const value = doc.getIn(segments);
    if (typeof value !== "string") {
        throw new ManifestSyncError(`${filePath} has no string ${field} field`);
    }
    return value;
}

function writeYamlVersion(
    filePath: string,
    content: string,
    version: string,
    segments: readonly string[],
    field: string,
): string {
    const doc = parseYamlDoc(filePath, content);
    const value = doc.getIn(segments);
    if (typeof value !== "string") {
        throw new ManifestSyncError(`${filePath} has no string ${field} field`);
    }
    doc.setIn(segments, version);
    return doc.toString();
}

// --- TOML (smol-toml validation + surgical span patch + post-verify) ---

function parseToml(filePath: string, content: string): Record<string, unknown> {
    try {
        return TOML.parse(content) as Record<string, unknown>;
    } catch (error) {
        throw new ManifestSyncError(
            `cannot parse ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

function readTomlVersion(
    filePath: string,
    content: string,
    segments: readonly string[],
    field: string,
): string {
    const parsed = parseToml(filePath, content);
    return resolveValue(filePath, parsed, segments, field);
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function unquoteTomlTable(header: string): string[] {
    const parts: string[] = [];
    let current = "";
    let quote: '"' | "'" | null = null;
    for (let i = 0; i < header.length; i += 1) {
        const ch = header[i]!;
        if (quote) {
            if (ch === "\\" && quote === '"' && i + 1 < header.length) {
                current += header[i + 1]!;
                i += 1;
            } else if (ch === quote) {
                quote = null;
            } else {
                current += ch;
            }
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === ".") {
            parts.push(current.trim());
            current = "";
        } else {
            current += ch;
        }
    }
    parts.push(current.trim());
    return parts.filter((part) => part.length > 0);
}

function writeTomlVersion(
    filePath: string,
    content: string,
    version: string,
    segments: readonly string[],
    field: string,
): string {
    // Confirm the file is valid TOML and the target field is a string.
    readTomlVersion(filePath, content, segments, field);

    const lines = content.split(/\r?\n/);
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    let currentTable: string[] = [];
    let patchedIndex = -1;

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        const trimmed = line.trim();
        if (trimmed.length === 0 || trimmed.startsWith("#")) continue;

        const tableMatch = /^\[(?:\[)?\s*([^\]]+?)\s*(?:\])?\]\s*(?:#.*)?$/.exec(trimmed);
        if (tableMatch) {
            currentTable = unquoteTomlTable(tableMatch[1]!);
            continue;
        }

        const keyMatch =
            /^(\s*)([A-Za-z0-9_.-]+|"[^"]+"|'[^']+')(\s*=\s*)("(?:[^"\\]|\\.)*"|'[^']*')(.*)$/.exec(
                line,
            );
        if (!keyMatch) continue;

        const fullPath = [...currentTable, ...unquoteTomlTable(keyMatch[2]!)];
        if (
            fullPath.length === segments.length &&
            fullPath.every((part, idx) => part === segments[idx])
        ) {
            const rawLiteral = keyMatch[4]!;
            const nextLiteral =
                rawLiteral.startsWith("'") && !version.includes("'")
                    ? `'${version}'`
                    : JSON.stringify(version);
            lines[i] = `${keyMatch[1]}${keyMatch[2]}${keyMatch[3]}${nextLiteral}${keyMatch[5]}`;
            patchedIndex = i;
            break;
        }
    }

    if (patchedIndex < 0) {
        throw new ManifestSyncError(
            `${filePath}: could not locate single-line TOML assignment for ${field}`,
        );
    }

    const updated = lines.join(eol);
    // Post-verify with smol-toml so the output is guaranteed valid TOML with the expected version.
    const verified = readTomlVersion(filePath, updated, segments, field);
    if (verified !== version) {
        throw new ManifestSyncError(`${filePath}: post-write verification failed for ${field}`);
    }
    return updated;
}

// --- XML (native lossless surgical span locator) ---

interface XmlTextSpan {
    readonly start: number;
    readonly end: number;
    readonly text: string;
}

function findXmlElementSpan(
    filePath: string,
    content: string,
    segments: readonly string[],
    field: string,
): XmlTextSpan {
    const stack: { name: string; contentStart: number }[] = [];
    let i = 0;
    const len = content.length;

    while (i < len) {
        const lt = content.indexOf("<", i);
        if (lt < 0) break;

        if (content.startsWith("<!--", lt)) {
            const close = content.indexOf("-->", lt + 4);
            if (close < 0)
                throw new ManifestSyncError(`cannot parse ${filePath}: unclosed XML comment`);
            i = close + 3;
            continue;
        }
        if (content.startsWith("<![CDATA[", lt)) {
            const close = content.indexOf("]]>", lt + 9);
            if (close < 0) throw new ManifestSyncError(`cannot parse ${filePath}: unclosed CDATA`);
            i = close + 3;
            continue;
        }
        if (content.startsWith("<?", lt)) {
            const close = content.indexOf("?>", lt + 2);
            if (close < 0)
                throw new ManifestSyncError(
                    `cannot parse ${filePath}: unclosed processing instruction`,
                );
            i = close + 2;
            continue;
        }
        if (content.startsWith("<!", lt)) {
            // DOCTYPE or other declaration
            let gt = lt + 2;
            let depth = 1;
            while (gt < len && depth > 0) {
                if (content[gt] === "<") depth += 1;
                else if (content[gt] === ">") depth -= 1;
                gt += 1;
            }
            if (depth !== 0)
                throw new ManifestSyncError(`cannot parse ${filePath}: unclosed XML declaration`);
            i = gt;
            continue;
        }

        // Find matching '>' respecting quoted attribute values.
        let gt = lt + 1;
        let quote: '"' | "'" | null = null;
        while (gt < len) {
            const ch = content[gt]!;
            if (quote) {
                if (ch === quote) quote = null;
            } else if (ch === '"' || ch === "'") {
                quote = ch;
            } else if (ch === ">") {
                break;
            }
            gt += 1;
        }
        if (gt >= len) throw new ManifestSyncError(`cannot parse ${filePath}: unclosed XML tag`);

        const inner = content.slice(lt + 1, gt).trim();
        if (inner.startsWith("/")) {
            const closeName = inner.slice(1).trim();
            const top = stack.pop();
            if (!top || top.name !== closeName) {
                throw new ManifestSyncError(
                    `cannot parse ${filePath}: mismatched closing tag </${closeName}>`,
                );
            }
            const pathNames = [...stack.map((entry) => entry.name), top.name];
            if (
                pathNames.length === segments.length &&
                pathNames.every((name, idx) => name === segments[idx])
            ) {
                const raw = content.slice(top.contentStart, lt);
                if (raw.includes("<")) {
                    throw new ManifestSyncError(
                        `${filePath}: XML element ${field} contains child elements, not a plain text version`,
                    );
                }
                const leading = raw.length - raw.trimStart().length;
                const trailing = raw.length - raw.trimEnd().length;
                const text = raw.trim();
                if (text.length === 0) {
                    throw new ManifestSyncError(`${filePath} has an empty ${field} element`);
                }
                return {
                    start: top.contentStart + leading,
                    end: lt - trailing,
                    text,
                };
            }
        } else {
            const selfClosing = inner.endsWith("/");
            const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(inner);
            if (!nameMatch) {
                throw new ManifestSyncError(
                    `cannot parse ${filePath}: invalid XML tag "<${inner}>"`,
                );
            }
            if (!selfClosing) {
                stack.push({ name: nameMatch[1]!, contentStart: gt + 1 });
            }
        }
        i = gt + 1;
    }

    if (stack.length > 0) {
        throw new ManifestSyncError(
            `cannot parse ${filePath}: unclosed XML tag <${stack.at(-1)!.name}>`,
        );
    }
    throw new ManifestSyncError(`${filePath} has no XML element at ${field}`);
}

function readXmlVersion(
    filePath: string,
    content: string,
    segments: readonly string[],
    field: string,
): string {
    return findXmlElementSpan(filePath, content, segments, field).text;
}

function writeXmlVersion(
    filePath: string,
    content: string,
    version: string,
    segments: readonly string[],
    field: string,
): string {
    const span = findXmlElementSpan(filePath, content, segments, field);
    return `${content.slice(0, span.start)}${version}${content.slice(span.end)}`;
}

// --- Public API ---

export function readManifestVersion(filePath: string, content: string, field = "version"): string {
    const segments = fieldSegments(filePath, field);
    switch (manifestFormat(filePath)) {
        case "json":
            return readJsonVersion(filePath, content, segments, field);
        case "yaml":
            return readYamlVersion(filePath, content, segments, field);
        case "toml":
            return readTomlVersion(filePath, content, segments, field);
        case "xml":
            return readXmlVersion(filePath, content, segments, field);
    }
}

export function writeManifestVersion(
    filePath: string,
    content: string,
    version: string,
    field = "version",
): string {
    const segments = fieldSegments(filePath, field);
    switch (manifestFormat(filePath)) {
        case "json":
            return writeJsonVersion(filePath, content, version, segments, field);
        case "yaml":
            return writeYamlVersion(filePath, content, version, segments, field);
        case "toml":
            return writeTomlVersion(filePath, content, version, segments, field);
        case "xml":
            return writeXmlVersion(filePath, content, version, segments, field);
    }
}

type PatternFile = Extract<VersionFile, { kind: "pattern" }>;

function patternRegex(pattern: string): RegExp {
    try {
        return new RegExp(pattern, "m");
    } catch (error) {
        throw new ManifestSyncError(
            `invalid pattern ${pattern}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

export function readPatternVersion(file: PatternFile, content: string): string {
    const match = patternRegex(file.pattern).exec(content);
    const version = match?.groups?.version;
    if (!version) {
        throw new ManifestSyncError(`${file.path}: pattern did not match a version group`);
    }
    return version;
}

export function writePatternVersion(file: PatternFile, content: string, version: string): string {
    const regex = patternRegex(file.pattern);
    if (!regex.test(content)) {
        throw new ManifestSyncError(`${file.path}: pattern did not match`);
    }
    const replacement = file.replace.replaceAll("{{version}}", version);
    return content.replace(regex, () => replacement);
}

export { escapeRegex };
