export interface VisualInsertOperation {
  anchorHeading?: string;
  anchorSnippet?: string;
  vaultImagePath: string;
  widthPx: number;
  caption?: string;
  captionPrefix?: string;
  includeCaptions: boolean;
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[=*_`~#>\[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugifyFilename(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "image"
  );
}

export function inferExtensionFromUrlOrMime(url: string, mime?: string): string {
  if (mime) {
    if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
    if (mime.includes("png")) return "png";
    if (mime.includes("webp")) return "webp";
    if (mime.includes("gif")) return "gif";
  }
  const clean = url.split("?")[0].split("#")[0].toLowerCase();
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "jpg";
  if (clean.endsWith(".png")) return "png";
  if (clean.endsWith(".webp")) return "webp";
  if (clean.endsWith(".gif")) return "gif";
  return "jpg";
}

function formatEmbedBlock(op: VisualInsertOperation): string[] {
  const embed = `> ![[${op.vaultImagePath}|${Math.max(150, op.widthPx)}]]`;
  if (!op.includeCaptions || !op.caption?.trim()) {
    return [embed];
  }
  const prefix = op.captionPrefix?.trim() ? `${op.captionPrefix.trim()} ` : "";
  return [embed, `> *${prefix}${op.caption.trim()}*`];
}

function findCodeAndFrontmatterMask(lines: string[]): boolean[] {
  const masked = new Array<boolean>(lines.length).fill(false);
  let i = 0;

  // Mask YAML frontmatter
  if (lines[0]?.trim() === "---") {
    masked[0] = true;
    for (i = 1; i < lines.length; i++) {
      masked[i] = true;
      if (lines[i].trim() === "---") {
        i++;
        break;
      }
    }
  }

  let inFence = false;
  for (; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inFence = !inFence;
      masked[i] = true;
      continue;
    }
    if (inFence) {
      masked[i] = true;
    }
  }
  return masked;
}

function findInsertionLineIndex(
  lines: string[],
  masked: boolean[],
  op: VisualInsertOperation
): number {
  // 1. Prefer exact snippet match if provided
  if (op.anchorSnippet) {
    const needle = normalizeForMatch(op.anchorSnippet);
    if (needle.length >= 6) {
      for (let i = 0; i < lines.length; i++) {
        if (masked[i]) continue;
        const lineNorm = normalizeForMatch(lines[i]);
        if (lineNorm.includes(needle) || needle.includes(lineNorm) && lineNorm.length >= 16) {
          // Advance to end of contiguous list/paragraph block so we don't break list indentation
          let end = i;
          const isList = /^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[i]);
          while (end + 1 < lines.length && !masked[end + 1]) {
            const nextTrim = lines[end + 1].trim();
            if (!nextTrim) break;
            if (/^#{1,6}\s+/.test(nextTrim)) break;
            if (!isList && /^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[end + 1])) break;
            end++;
          }
          return end;
        }
      }
    }
  }

  // 2. Match heading text
  if (op.anchorHeading) {
    const targetHeading = normalizeForMatch(op.anchorHeading);
    if (targetHeading) {
      for (let i = 0; i < lines.length; i++) {
        if (masked[i]) continue;
        const match = lines[i].match(/^#{1,6}\s+(.+)$/);
        if (!match) continue;
        const headingNorm = normalizeForMatch(match[1]);
        if (
          headingNorm === targetHeading ||
          headingNorm.includes(targetHeading) ||
          targetHeading.includes(headingNorm)
        ) {
          // Place cleanly after the first short paragraph right below this heading (or right below heading)
          let cursor = i + 1;
          while (cursor < lines.length && !lines[cursor].trim()) {
            cursor++;
          }
          if (cursor >= lines.length || /^#{1,6}\s+/.test(lines[cursor])) {
            return i;
          }
          let end = cursor;
          while (end + 1 < lines.length && !masked[end + 1]) {
            const nextTrim = lines[end + 1].trim();
            if (!nextTrim || /^#{1,6}\s+/.test(nextTrim)) break;
            end++;
          }
          return end;
        }
      }
    }
  }

  // Fallback: end of note
  return lines.length - 1;
}

/**
 * Inserts image embeds cleanly below matched sections without splitting paragraphs or code blocks.
 */
export function insertVisualsIntoMarkdown(
  markdown: string,
  operations: VisualInsertOperation[]
): { content: string; insertedCount: number } {
  const lines = markdown.split(/\r?\n/);
  const masked = findCodeAndFrontmatterMask(lines);
  const fullTextLower = markdown.toLowerCase();

  // Collect insertions sorted bottom-to-top so earlier line indices don't shift
  const scheduled: Array<{ lineIndex: number; block: string[] }> = [];

  for (const op of operations) {
    if (fullTextLower.includes(op.vaultImagePath.toLowerCase())) {
      continue;
    }
    const lineIndex = findInsertionLineIndex(lines, masked, op);
    scheduled.push({ lineIndex, block: formatEmbedBlock(op) });
  }

  // Sort descending by lineIndex, preserving original order on ties
  scheduled.sort((a, b) => b.lineIndex - a.lineIndex);

  for (const item of scheduled) {
    const insertAt = Math.min(item.lineIndex + 1, lines.length);
    const needsLeadingBlank =
      insertAt > 0 && lines[insertAt - 1].trim() !== "";
    const needsTrailingBlank =
      insertAt < lines.length && lines[insertAt].trim() !== "";

    const toSplice = [
      ...(needsLeadingBlank ? [""] : []),
      ...item.block,
      ...(needsTrailingBlank ? [""] : []),
    ];
    lines.splice(insertAt, 0, ...toSplice);
  }

  return {
    content: lines.join("\n"),
    insertedCount: scheduled.length,
  };
}
