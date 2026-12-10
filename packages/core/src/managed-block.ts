import type { Problems } from "./problems.ts";

/** Deterministic 32-bit FNV-1a hex hash for managed-block integrity markers. */
function fnv1aHex(text: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
}

function normalizeBody(body: string): string {
    return body.replace(/\r\n/g, "\n").replace(/\n+$/, "");
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function beginMarker(section: string, command: string): string {
    return `# @@hatsu-managed:begin ${section} (managed by \`${command}\`; do not edit by hand)`;
}

function endMarker(section: string, body: string): string {
    return `# @@hatsu-managed:end ${section} ${fnv1aHex(normalizeBody(body))}`;
}

export function renderManagedBlock(section: string, command: string, body: string): string {
    const normalized = normalizeBody(body);
    return `${beginMarker(section, command)}\n${normalized}\n${endMarker(section, normalized)}`;
}

interface BlockMatch {
    readonly start: number;
    readonly end: number;
    readonly body: string;
    readonly hash: string;
}

function findBlock(content: string, section: string): { match?: BlockMatch; error?: string } {
    const beginRe = new RegExp(`^# @@hatsu-managed:begin ${escapeRegex(section)}(?: .*)?$`, "gm");
    const endRe = new RegExp(`^# @@hatsu-managed:end ${escapeRegex(section)} ([0-9a-f]{8})$`, "gm");

    const begins = [...content.matchAll(beginRe)];
    const ends = [...content.matchAll(endRe)];
    if (begins.length === 0 && ends.length === 0) return {};
    if (begins.length !== 1 || ends.length !== 1) {
        return { error: `managed block "${section}" has unbalanced markers` };
    }

    const begin = begins[0]!;
    const end = ends[0]!;
    if (begin.index === undefined || end.index === undefined || end.index <= begin.index) {
        return { error: `managed block "${section}" has malformed marker order` };
    }

    const bodyStart = begin.index + begin[0].length + 1;
    const bodyEnd = end.index > 0 && content[end.index - 1] === "\n" ? end.index - 1 : end.index;
    const body = bodyStart <= bodyEnd ? content.slice(bodyStart, bodyEnd) : "";

    return {
        match: {
            start: begin.index,
            end: end.index + end[0].length,
            body,
            hash: end[1]!,
        },
    };
}

export interface SyncManagedBlockOptions {
    /** TOML table header (for example `[git]`) to insert the block inside when not yet present. */
    readonly afterHeader?: string;
}

/**
 * Insert or update a `# @@hatsu-managed` block in `content`, preserving all surrounding text.
 */
export function syncManagedBlock(
    content: string,
    section: string,
    command: string,
    body: string,
    options: SyncManagedBlockOptions = {},
): string {
    const normalized = content.replace(/\r\n/g, "\n");
    const block = renderManagedBlock(section, command, body);
    const found = findBlock(normalized, section);
    if (found.error) throw new Error(found.error);

    if (found.match) {
        const before = normalized.slice(0, found.match.start);
        const after = normalized.slice(found.match.end);
        const result = `${before}${block}${after}`;
        return result.endsWith("\n") ? result : `${result}\n`;
    }

    if (options.afterHeader) {
        const lines = normalized.split("\n");
        const headerIndex = lines.findIndex((line) => line.trim() === options.afterHeader);
        if (headerIndex >= 0) {
            let insertAt = lines.length;
            for (let i = headerIndex + 1; i < lines.length; i += 1) {
                if (/^\s*\[/.test(lines[i]!)) {
                    insertAt = i;
                    break;
                }
            }
            while (insertAt > headerIndex + 1 && lines[insertAt - 1]!.trim() === "") {
                insertAt -= 1;
            }
            const beforeLines = lines.slice(0, insertAt);
            const afterLines = lines.slice(insertAt);
            const prefix = beforeLines.join("\n");
            const suffix = afterLines.join("\n").replace(/^\n+/, "");
            const joined =
                suffix.length > 0
                    ? `${prefix}\n\n${block}\n\n${suffix}`
                    : `${prefix}\n\n${block}\n`;
            return joined.endsWith("\n") ? joined : `${joined}\n`;
        }

        const trimmed = normalized.replace(/\n+$/, "");
        const prefix = trimmed.length > 0 ? `${trimmed}\n\n` : "";
        return `${prefix}${options.afterHeader}\n${block}\n`;
    }

    const trimmed = normalized.replace(/\n+$/, "");
    const prefix = trimmed.length > 0 ? `${trimmed}\n\n` : "";
    return `${prefix}${block}\n`;
}

/** Verify that a managed block is present, untampered, and matches the expected body. */
export function checkManagedBlock(
    content: string,
    section: string,
    command: string,
    body: string,
): Problems {
    const normalized = content.replace(/\r\n/g, "\n");
    const found = findBlock(normalized, section);
    if (found.error) return [found.error];
    if (!found.match) {
        return [`managed block "${section}" is missing; run \`${command}\``];
    }

    const expectedBody = normalizeBody(body);
    const actualHash = fnv1aHex(normalizeBody(found.match.body));
    if (actualHash !== found.match.hash) {
        return [`managed block "${section}" was edited by hand; run \`${command}\``];
    }
    if (normalizeBody(found.match.body) !== expectedBody) {
        return [`managed block "${section}" is out of date; run \`${command}\``];
    }
    return [];
}

/** Remove a managed block from `content`, leaving surrounding content intact. */
export function removeManagedBlock(
    content: string,
    section: string,
): { content: string; removed: boolean } {
    const normalized = content.replace(/\r\n/g, "\n");
    const found = findBlock(normalized, section);
    if (found.error) throw new Error(found.error);
    if (!found.match) return { content: normalized, removed: false };

    const before = normalized.slice(0, found.match.start).replace(/\n+$/, "");
    const after = normalized.slice(found.match.end).replace(/^\n+/, "");
    if (before.length === 0 && after.length === 0) return { content: "", removed: true };
    if (before.length === 0) return { content: `${after}\n`.replace(/\n+$/, "\n"), removed: true };
    if (after.length === 0) return { content: `${before}\n`, removed: true };
    return { content: `${before}\n\n${after}\n`.replace(/\n+$/, "\n"), removed: true };
}
