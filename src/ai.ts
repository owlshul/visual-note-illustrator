import type {
  AiProvider,
  DeviceApiKeys,
  HttpRequestFn,
  VisualConceptSuggestion,
  VisualPluginSettings,
} from "./types";

function stripFrontmatterAndImages(markdown: string): string {
  let body = markdown;
  if (body.startsWith("---\n") || body.startsWith("---\r\n")) {
    const endIdx = body.indexOf("\n---", 3);
    if (endIdx !== -1) {
      body = body.slice(endIdx + 4);
    }
  }
  // Remove already embedded markdown/wikilink images so AI focuses on un-illustrated concepts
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

function buildPrompt(noteTitle: string, markdownBody: string, maxImages: number): string {
  const truncated =
    markdownBody.length > 14000
      ? `${markdownBody.slice(0, 14000)}\n\n[Note truncated for analysis]`
      : markdownBody;

  return [
    "You are helping a visual learner enrich an Obsidian study note with relevant educational images (portraits of thinkers/leaders, historical photos, maps, diagrams, monuments, institutional buildings).",
    `Analyze the note "${noteTitle}" and pick up to ${maxImages} distinct, high-impact moments where an image genuinely helps memory and understanding.`,
    "",
    "Rules:",
    "- Pick concrete, searchable visual subjects (e.g., 'Thomas Hobbes Leviathan frontispiece', 'Treaty of Westphalia 1648', 'Parliament of India Sansad Bhavan', 'Prisoner dilemma matrix diagram', 'Hannah Arendt'). Avoid abstract vague concepts that return poor photos.",
    "- For each suggestion, specify EITHER `anchorHeading` (exact Markdown heading text without `#` symbols, matching a heading in the note) OR `anchorSnippet` (an exact short phrase/line copied verbatim from the note) so the image can be placed cleanly right below that section.",
    "- Provide 2 to 3 concise image search queries in `searchQueries` ordered from most specific to broader Wikipedia-friendly terms.",
    "- Write a crisp 1-sentence `caption` (10-20 words) connecting the visual to the note.",
    "- Return ONLY a valid JSON array of objects with keys: `concept`, `anchorHeading`, `anchorSnippet`, `searchQueries`, `caption`, `reason`.",
    "",
    "Note content:",
    "<<<NOTE>>>",
    truncated,
    "<<<END_NOTE>>>",
  ].join("\n");
}

function normalizeSuggestions(rawItems: unknown[], maxImages: number): VisualConceptSuggestion[] {
  const out: VisualConceptSuggestion[] = [];
  for (let i = 0; i < rawItems.length && out.length < maxImages; i++) {
    const item = rawItems[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") continue;

    const concept = String(item.concept ?? "").trim();
    const caption = String(item.caption ?? "").trim();
    const anchorHeading =
      typeof item.anchorHeading === "string"
        ? item.anchorHeading.replace(/^#+\s*/, "").trim()
        : undefined;
    const anchorSnippet =
      typeof item.anchorSnippet === "string" ? item.anchorSnippet.trim() : undefined;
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
      searchQueries: queries.slice(0, 3),
      caption: caption || concept,
      reason: String(item.reason ?? "").trim(),
    });
  }
  return out;
}

export function getActiveApiKey(provider: AiProvider, keys: DeviceApiKeys): string {
  if (provider === "gemini") return keys.geminiApiKey.trim();
  if (provider === "groq") return keys.groqApiKey.trim();
  return keys.openrouterApiKey.trim();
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

  const provider = settings.aiProvider;
  const apiKey = getActiveApiKey(provider, keys);
  if (!apiKey) {
    throw new Error(
      `Missing API key for ${provider.toUpperCase()}. Add it in Visual Note Illustrator settings.`
    );
  }

  const prompt = buildPrompt(noteTitle, cleaned, settings.maxImagesPerNote);
  let rawText = "";

  if (provider === "gemini") {
    const preferred = settings.geminiModel.trim() || "gemini-2.5-flash";
    const candidates = Array.from(
      new Set([preferred, "gemini-2.5-flash-lite", "gemini-2.0-flash"])
    );
    let lastError = "Gemini API request failed.";

    for (const model of candidates) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await http({
        url,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.3,
            responseMimeType: "application/json",
          },
        }),
      });

      if (res.status >= 200 && res.status < 300) {
        const data = res.json as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        break;
      }

      const errMsg =
        (res.json as { error?: { message?: string } })?.error?.message || res.text;
      lastError = `Gemini API error (${res.status}): ${errMsg}`;
      if (res.status !== 503 && res.status !== 429) {
        throw new Error(lastError);
      }
    }

    if (!rawText) {
      throw new Error(lastError);
    }
  } else {
    const isGroq = provider === "groq";
    const url = isGroq
      ? "https://api.groq.com/openai/v1/chat/completions"
      : "https://openrouter.ai/api/v1/chat/completions";
    const model = isGroq
      ? settings.groqModel.trim() || "llama-3.3-70b-versatile"
      : settings.openrouterModel.trim() || "openrouter/free";

    const res = await http({
      url,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        messages: [
          {
            role: "system",
            content:
              "You extract visual study concepts from notes and respond strictly with a JSON array.",
          },
          { role: "user", content: prompt },
        ],
      }),
    });

    if (res.status < 200 || res.status >= 300) {
      const errMsg = (res.json as { error?: { message?: string } })?.error?.message || res.text;
      throw new Error(`${provider.toUpperCase()} API error (${res.status}): ${errMsg}`);
    }

    const data = res.json as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    rawText = data.choices?.[0]?.message?.content ?? "";
  }

  const parsed = extractJsonArray(rawText);
  const suggestions = normalizeSuggestions(parsed, settings.maxImagesPerNote);
  if (suggestions.length === 0) {
    throw new Error("AI found no clear visual concepts to illustrate in this note.");
  }
  return suggestions;
}
