import type {
  AiProvider,
  DeviceApiKeys,
  HttpRequestFn,
  ImageCandidate,
  VisualConceptSuggestion,
  VisualPluginSettings,
} from "./types";

function detectMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  // GIF: GIF87a / GIF89a
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return "image/gif";
  }
  return null;
}

function toLightweightThumbUrl(url: string, targetWidth = 400): string {
  return url.replace(/\/(\d+)px-([^/?]+)(\?.*)?$/, `/${targetWidth}px-$2$3`);
}

function stripFrontmatterAndImages(markdown: string): string {
  let body = markdown;
  if (body.startsWith("---\n") || body.startsWith("---\r\n")) {
    const endIdx = body.indexOf("\n---", 3);
    if (endIdx !== -1) {
      body = body.slice(endIdx + 4);
    }
  }
  body = body.replace(/!\[\[[^\]]+\]\]/g, "");
  body = body.replace(/!\[[^\]]*\]\([^)]+\)/g, "");
  return body.trim();
}

export function extractJsonArray(rawText: string): unknown[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as { items?: unknown[] }).items)) {
      return (parsed as { items: unknown[] }).items;
    }
  } catch {
    // Fallback: slice first [...] block
  }

  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start >= 0 && end > start) {
    const sliced = cleaned.slice(start, end + 1);
    const parsed = JSON.parse(sliced);
    if (Array.isArray(parsed)) return parsed;
  }

  throw new Error("AI did not return a valid JSON list of visual suggestions.");
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

function findContextExcerpt(
  markdownBody: string,
  heading?: string,
  snippet?: string
): string {
  const lines = markdownBody.split(/\r?\n/);
  const target = (snippet || heading || "")
    .toLowerCase()
    .replace(/[=*_`~#>\[\]]/g, "")
    .trim();
  if (target.length >= 4) {
    for (let i = 0; i < lines.length; i++) {
      const norm = lines[i]
        .toLowerCase()
        .replace(/[=*_`~#>\[\]]/g, "")
        .trim();
      if (norm.includes(target)) {
        return lines.slice(Math.max(0, i - 1), Math.min(lines.length, i + 6)).join("\n").slice(0, 700);
      }
    }
  }
  return markdownBody.slice(0, 500);
}

function buildPrompt(noteTitle: string, markdownBody: string, maxImages: number): string {
  const truncated =
    markdownBody.length > 14000
      ? `${markdownBody.slice(0, 14000)}\n\n[Note truncated for analysis]`
      : markdownBody;

  return [
    "You are a visual learning editor designing inline study visuals like ChatGPT does in its best educational explanations.",
    `Analyze the note "${noteTitle}" and select ONLY up to ${maxImages} genuinely high-value visual moments that clarify the CORE argument of a section.`,
    "",
    "STRICT RELEVANCE RULES (critical):",
    "1. NEVER pick a scholar, commentator, or person who is only name-dropped in a passing citation (e.g. if a sentence says 'McIlwain argues...' while explaining Athenian constitutionalism, do NOT show McIlwain's portrait—show the Athenian Assembly/Pnyx or Aristotle's classification!).",
    "2. NEVER suggest flags, coats of arms, national emblems (like State Emblem of India / Ashoka Chakra), seals, logos, signatures, or blank outline maps. They add clutter, not understanding.",
    "3. NEVER invent imaginary textbook diagrams (like 'Diagram of De Facto vs De Jure Asymmetry') that won't exist on Wikipedia/Wikimedia. Instead, pick REAL, well-documented subjects from the note that actually have iconic maps, historical photographs, landmarks, documents, or portraits on Wikipedia (e.g. 'Instrument of Accession (Jammu and Kashmir)', 'States and union territories of India', 'Seven Sister States', 'Parliament House, New Delhi', 'B. R. Ambedkar').",
    "4. NEVER pick multiple overlapping legal clauses that point to the same generic topic. Prefer 2–4 distinct, genuinely visual moments.",
    "",
    "Output JSON array of objects, each with:",
    "- `concept`: specific visual subject (e.g., 'Magna Carta (1215) Manuscript')",
    "- `anchorHeading`: exact Markdown heading text from the note (without `#` or `==` or `**`) where it fits best",
    "- `anchorSnippet`: exact short verbatim phrase from the paragraph it directly illustrates",
    "- `wikipediaTitle`: best exact English Wikipedia article title for this visual (e.g., 'Magna Carta', 'Declaration of the Rights of Man and of the Citizen', 'Athenian democracy'), or empty string if none",
    "- `visualGoal`: 1 concise sentence describing exactly what the ideal image should show",
    "- `avoid`: what off-topic or generic images to reject (e.g., 'avoid modern UK flag, generic gavel, or minor historian portraits')",
    "- `searchQueries`: 2 to 3 targeted Wikimedia/Wikipedia search queries",
    "- `caption`: 1 informative study caption (12-22 words) explaining why this visual matters to the note",
    "- `reason`: brief note explaining why this visual is central (not tangential)",
    "",
    "Return ONLY valid JSON.",
    "",
    "Note content:",
    "<<<NOTE>>>",
    truncated,
    "<<<END_NOTE>>>",
  ].join("\n");
}

function normalizeSuggestions(
  rawItems: unknown[],
  maxImages: number,
  markdownBody: string
): VisualConceptSuggestion[] {
  const out: VisualConceptSuggestion[] = [];
  for (let i = 0; i < rawItems.length && out.length < maxImages; i++) {
    const item = rawItems[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") continue;

    const concept = String(item.concept ?? "").trim();
    const caption = String(item.caption ?? "").trim();
    const anchorHeading =
      typeof item.anchorHeading === "string"
        ? item.anchorHeading.replace(/^#+\s*/, "").replace(/==|\*\*/g, "").trim()
        : undefined;
    const anchorSnippet =
      typeof item.anchorSnippet === "string" ? item.anchorSnippet.trim() : undefined;
    const wikipediaTitle =
      typeof item.wikipediaTitle === "string" ? item.wikipediaTitle.trim() : undefined;
    const visualGoal = String(item.visualGoal ?? concept).trim();
    const avoid = typeof item.avoid === "string" ? item.avoid.trim() : undefined;
    const queries = Array.isArray(item.searchQueries)
      ? item.searchQueries.map((q) => String(q).trim()).filter(Boolean)
      : concept
      ? [concept]
      : [];

    if (!concept || queries.length === 0) continue;

    out.push({
      id: `vis-${i + 1}`,
      concept,
      anchorHeading: anchorHeading || undefined,
      anchorSnippet: anchorSnippet || undefined,
      wikipediaTitle: wikipediaTitle || undefined,
      visualGoal,
      avoid: avoid || undefined,
      searchQueries: queries.slice(0, 3),
      caption: caption || concept,
      reason: String(item.reason ?? "").trim(),
      contextExcerpt: findContextExcerpt(markdownBody, anchorHeading, anchorSnippet),
    });
  }
  return out;
}

export function getActiveApiKey(provider: AiProvider, keys: DeviceApiKeys): string {
  if (provider === "gemini") return keys.geminiApiKey.trim();
  if (provider === "groq") return keys.groqApiKey.trim();
  if (provider === "openai") return keys.openaiApiKey.trim();
  return keys.openrouterApiKey.trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runGeminiRequest(
  apiKey: string,
  preferredModel: string,
  parts: Array<Record<string, unknown>>,
  http: HttpRequestFn,
  temperature = 0.25
): Promise<string> {
  const candidates = Array.from(
    new Set([preferredModel.trim() || "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"])
  );
  let lastError = "Gemini API request failed.";

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await http({
      url,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature,
          responseMimeType: "application/json",
        },
      }),
    });

    if (res.status >= 200 && res.status < 300) {
      const data = res.json as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      if (text) return text;
    }

    const errMsg =
      (res.json as { error?: { message?: string } })?.error?.message || res.text;
    lastError = `Gemini API error (${res.status}): ${errMsg}`;
    if (res.status !== 503 && res.status !== 429) {
      throw new Error(lastError);
    }
    if (i < candidates.length - 1) {
      await sleep(600);
    }
  }

  throw new Error(lastError);
}

async function runProviderOnce(
  provider: AiProvider,
  apiKey: string,
  prompt: string,
  settings: VisualPluginSettings,
  http: HttpRequestFn
): Promise<string> {
  if (provider === "gemini") {
    return runGeminiRequest(
      apiKey,
      settings.geminiModel,
      [{ text: prompt }],
      http,
      0.25
    );
  }

  const endpointMap: Record<Exclude<AiProvider, "gemini">, { url: string; model: string }> = {
    groq: {
      url: "https://api.groq.com/openai/v1/chat/completions",
      model: settings.groqModel.trim() || "llama-3.3-70b-versatile",
    },
    openrouter: {
      url: "https://openrouter.ai/api/v1/chat/completions",
      model: settings.openrouterModel.trim() || "openrouter/free",
    },
    openai: {
      url: "https://api.openai.com/v1/chat/completions",
      model: settings.openaiModel.trim() || "gpt-4o-mini",
    },
  };

  const target = endpointMap[provider];
  const res = await http({
    url: target.url,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: target.model,
      temperature: 0.25,
      messages: [
        {
          role: "system",
          content:
            "You extract high-relevance visual study concepts from notes and respond strictly with a JSON array.",
        },
        { role: "user", content: prompt },
      ],
    }),
  });

  if (res.status < 200 || res.status >= 300) {
    const errMsg =
      (res.json as { error?: { message?: string } })?.error?.message || res.text;
    throw new Error(`${provider.toUpperCase()} API error (${res.status}): ${errMsg}`);
  }

  const data = res.json as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content ?? "";
}

export async function analyzeNoteForVisuals(
  noteTitle: string,
  markdown: string,
  settings: VisualPluginSettings,
  keys: DeviceApiKeys,
  http: HttpRequestFn
): Promise<VisualConceptSuggestion[]> {
  const cleaned = stripFrontmatterAndImages(markdown);
  if (cleaned.length < 40) {
    throw new Error("This note is too short to analyze for visual suggestions.");
  }

  const prompt = buildPrompt(noteTitle, cleaned, settings.maxImagesPerNote);

  const order: AiProvider[] = Array.from(
    new Set<AiProvider>([settings.aiProvider, "gemini", "openrouter", "groq", "openai"])
  ).filter((p) => getActiveApiKey(p, keys).length > 0);

  if (order.length === 0) {
    throw new Error(
      "No AI API key found. Add a Gemini/OpenRouter/Groq key in Visual Note Illustrator settings or configure Plato Reader."
    );
  }

  let lastError: Error | null = null;
  for (const provider of order) {
    try {
      const apiKey = getActiveApiKey(provider, keys);
      const rawText = await runProviderOnce(provider, apiKey, prompt, settings, http);
      const parsed = extractJsonArray(rawText);
      const suggestions = normalizeSuggestions(parsed, settings.maxImagesPerNote, cleaned);
      if (suggestions.length > 0) {
        return suggestions;
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError ?? new Error("AI found no clear visual concepts to illustrate in this note.");
}

export interface VisionRerankResult {
  candidates: ImageCandidate[];
  accepted: boolean;
  improvedCaption?: string;
  relevanceNote?: string;
}

/**
 * Inspects actual candidate thumbnails using Gemini Vision against the note excerpt
 * and visualGoal to pick the genuinely best educational match—or reject irrelevant clutter.
 */
export async function rerankCandidatesWithVision(
  noteTitle: string,
  suggestion: VisualConceptSuggestion,
  rawCandidates: ImageCandidate[],
  settings: VisualPluginSettings,
  keys: DeviceApiKeys,
  http: HttpRequestFn,
  excludeUrls: Set<string> = new Set()
): Promise<VisionRerankResult> {
  const candidates = rawCandidates.filter(
    (c) => !excludeUrls.has(c.url.split("?")[0])
  );
  if (candidates.length === 0) {
    return { candidates: [], accepted: false, relevanceNote: "No unique candidates found." };
  }

  const geminiKey = keys.geminiApiKey.trim();
  if (!geminiKey) {
    return { candidates, accepted: true };
  }

  const inspectList = candidates.slice(0, 6);
  const fetched = await Promise.all(
    inspectList.map(async (cand, idx) => {
      try {
        // Use exact thumbnailUrl/url returned by API — rewriting Wikimedia px widths causes 404/429 on CDN!
        const thumbUrl = cand.thumbnailUrl || cand.url;
        const res = await http({
          url: thumbUrl,
          method: "GET",
          headers: { "Api-User-Agent": "VisualNoteIllustrator/1.3 (Obsidian Plugin)" },
        });
        if (res.status >= 200 && res.status < 300 && res.arrayBuffer.byteLength > 0 && res.arrayBuffer.byteLength < 3_000_000) {
          const bytes = new Uint8Array(res.arrayBuffer);
          const mimeType = detectMimeFromBytes(bytes);
          if (!mimeType) return null;
          return {
            idx,
            cand,
            mimeType,
            b64: uint8ToBase64(bytes),
          };
        }
      } catch {
        // Ignore broken thumbnails
      }
      return null;
    })
  );

  const valid = fetched.filter((x): x is NonNullable<typeof x> => x !== null);
  if (valid.length === 0) {
    return {
      candidates,
      accepted: false,
      relevanceNote: "Could not load candidate thumbnails for visual verification.",
    };
  }

  const parts: Array<Record<string, unknown>> = [
    {
      text: [
        `You are judging candidate images for a study note titled "${noteTitle}".`,
        `Concept: ${suggestion.concept}`,
        `Visual Goal: ${suggestion.visualGoal}`,
        suggestion.avoid ? `Avoid: ${suggestion.avoid}` : "",
        `Note section excerpt:\n"""\n${suggestion.contextExcerpt ?? ""}\n"""`,
        "",
        "Task: Inspect each candidate image AND read its real title/source description below.",
        "1. STRICT REJECTION: Set bestIndex: -1 if ALL candidates are generic government emblems/crests (like Lion Capital / State Emblem), flags, seals, blurry scans, overly broad maps (e.g. whole British Empire when only Kashmir 1947 is discussed), or loosely related clutter. The user wants zero manual scrolling—only accept if the top image is genuinely crisp, specific, and helpful!",
        "2. Pick the real image whose actual visual content + source caption is most directly relevant to this note section.",
        "3. Write `improvedCaption` strictly grounded in what the CHOSEN image actually depicts (using its real title/description) and why it connects to the note—never invent details not in the real image.",
        "Return ONLY JSON: {\"bestIndex\": <number from candidates or -1 if none fit>, \"orderedIndices\": [<all candidate indices best to worst>], \"improvedCaption\": \"<concise 1-sentence caption grounded in the actual chosen image>\", \"relevanceNote\": \"<brief 1-sentence explanation of why it fits or why none fit>\"}",
        "",
        "Candidates:",
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];

  for (const item of valid) {
    parts.push({
      text: `\nCandidate [${item.idx}] (${item.cand.source}): "${item.cand.title}"${
        item.cand.description ? ` — ${item.cand.description}` : ""
      }`,
    });
    parts.push({
      inline_data: {
        mime_type: item.mimeType,
        data: item.b64,
      },
    });
  }

  try {
    const raw = await runGeminiRequest(
      geminiKey,
      settings.geminiModel,
      parts,
      http,
      0.15
    );
    const parsed = extractJsonObject(raw);
    if (!parsed) return { candidates, accepted: true };

    const bestIndex = typeof parsed.bestIndex === "number" ? parsed.bestIndex : 0;
    const orderedRaw = Array.isArray(parsed.orderedIndices)
      ? parsed.orderedIndices.filter((n): n is number => typeof n === "number" && n >= 0 && n < candidates.length)
      : [];

    const seen = new Set<number>();
    const reordered: ImageCandidate[] = [];
    if (bestIndex >= 0 && bestIndex < candidates.length) {
      seen.add(bestIndex);
      reordered.push(candidates[bestIndex]);
    }
    for (const idx of orderedRaw) {
      if (!seen.has(idx)) {
        seen.add(idx);
        reordered.push(candidates[idx]);
      }
    }
    for (let i = 0; i < candidates.length; i++) {
      if (!seen.has(i)) reordered.push(candidates[i]);
    }

    return {
      candidates: reordered,
      accepted: bestIndex >= 0,
      improvedCaption:
        typeof parsed.improvedCaption === "string" && parsed.improvedCaption.trim()
          ? parsed.improvedCaption.trim()
          : undefined,
      relevanceNote:
        typeof parsed.relevanceNote === "string" && parsed.relevanceNote.trim()
          ? parsed.relevanceNote.trim()
          : undefined,
    };
  } catch {
    return { candidates, accepted: true };
  }
}
