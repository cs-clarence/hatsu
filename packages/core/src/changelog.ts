const VERSION_HEADING_TOKEN = /^##\s+\[?([^\s\]]+)\]?(?:\s|$)/;

/** Find the line index of the first `## ` heading outside fenced code blocks, or -1. */
function firstSectionLine(lines: readonly string[]): number {
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (/^\s*```/.test(line)) {
            inFence = !inFence;
            continue;
        }
        if (!inFence && /^##\s+/.test(line)) return i;
    }
    return -1;
}

/** Remove an existing `## ` section matching `token` (e.g. `v0.5.0`) for idempotent re-prepares. */
function removeMatchingSection(lines: readonly string[], token: string): string[] {
    const out: string[] = [];
    let inFence = false;
    let skipping = false;
    for (const line of lines) {
        if (/^\s*```/.test(line)) {
            inFence = !inFence;
            if (!skipping) out.push(line);
            continue;
        }
        if (!inFence && /^##\s+/.test(line)) {
            const match = VERSION_HEADING_TOKEN.exec(line);
            skipping = match?.[1] === token;
        }
        if (!skipping) out.push(line);
    }
    return out;
}

/**
 * Prepend a newly rendered release changelog entry to an existing CHANGELOG file,
 * preserving any top-level header/preamble and all previous release sections.
 */
export function prependChangelog(existing: string | null, entry: string): string {
    const normalizedEntry = entry.replace(/\r\n/g, "\n").trim();
    if (!normalizedEntry) {
        return existing ?? "";
    }
    if (existing === null || existing.trim() === "") {
        return `${normalizedEntry}\n`;
    }

    const existingLines = existing.replace(/\r\n/g, "\n").split("\n");
    const firstExistingSection = firstSectionLine(existingLines);

    const preamble = (
        firstExistingSection === -1 ? existingLines : existingLines.slice(0, firstExistingSection)
    )
        .join("\n")
        .trimEnd();
    let restLines = firstExistingSection === -1 ? [] : existingLines.slice(firstExistingSection);

    const entryLines = normalizedEntry.split("\n");
    const firstEntrySection = firstSectionLine(entryLines);
    const entryBodyLines =
        preamble.trim().length > 0 && firstEntrySection > 0
            ? entryLines.slice(firstEntrySection)
            : entryLines;

    const entryHeadingToken = VERSION_HEADING_TOKEN.exec(entryBodyLines[0] ?? "")?.[1];
    if (entryHeadingToken && restLines.length > 0) {
        restLines = removeMatchingSection(restLines, entryHeadingToken);
    }

    const parts = [preamble, entryBodyLines.join("\n").trim(), restLines.join("\n").trim()].filter(
        (part) => part.length > 0,
    );
    return `${parts.join("\n\n")}\n`;
}
