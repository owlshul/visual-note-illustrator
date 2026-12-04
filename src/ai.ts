import type {
  AiProvider,
  DeviceApiKeys,
  HttpRequestFn,
  ImageCandidate,
  ScoreBreakdown,
  VisualConceptSuggestion,
  VisualPluginSettings,
  VisualPriority,
} from "./types";

function detectMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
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
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return "image/gif";
  }
  return null;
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
        return lines.slice(Math.max(0, i - 1), Math.min(lines.length, i + 6)).join("\n").slice(0, 750);
      }
    }
  }
  return markdownBody.slice(0, 500);
}

const STAGE1_SYSTEM_INSTRUCTION = `# ROLE: Visual Learning & Study Note Illustrator

You help a Political Science / Law / UPSC student enrich their Obsidian study notes with the most helpful visual learning aids.

## 1. WHAT IMAGES TO PICK (CRITICAL PREFERENCES)
1. **PREFER DIAGRAMS, INFOGRAPHICS, FLOWCHARTS, COMPARISON TABLES & STUDY SLIDES**:
   - Whenever a section explains a doctrine, legal case, constitutional provision, comparison, rights, or theory (e.g. Basic Structure Doctrine, Habeas Corpus / Writs, Shankari Prasad vs Sajjan Singh, Maneka Gandhi case, Emergency 352/356/360, Hegemony), look for an **infographic, summary chart, mindmap, comparison table, or educational slide** showing the key points visually!
   - NEVER suggest photos of courtrooms, parliament buildings, lawyers in robes, government offices, streets, or generic places! Place photos do not help visual conceptual memory.
2. **PORTRAITS OF PEOPLE**:
   - If a major thinker, philosopher, or leader is central to a section, suggest a clean portrait of that person.
3. **MAPS**:
   - Suggest a map ONLY when geographical territory or borders actually matter.

## 2. HOW TO WRITE NATURAL SEARCH QUERIES (DO NOT OVER-SPECIFY!)
Search engines fail when queries are too long or robotic. Write **natural, short 3–6 word queries** like a student searching Google Images:
- Good: \`"basic structure doctrine infographic"\`, \`"writs indian constitution chart"\`, \`"shankari prasad vs sajjan singh"\`, \`"emergency provisions 352 356 360 chart"\`, \`"maneka gandhi case upsc"\`, \`"antonio gramsci portrait"\`
- Bad (too long/robotic): \`"Supreme Court of India constitutional bench landmark ruling 1973 courtroom archival photograph"\`

Rules for fields:
- \`primary_search_query\`: 3–6 natural words, adding \`infographic\`, \`diagram\`, \`chart\`, or \`mindmap\` for concepts/doctrines/cases, or \`portrait\` for people.
- \`alternative_search_queries\`: 2 other natural short variations (e.g. one with \`chart\`/\`diagram\`, one with \`upsc\`/\`summary\` or plain concept name).
- \`wikipedia_title\`: ONLY set this for **PORTRAITS** or **MAPS** or **HISTORICAL DOCUMENTS** (leave \`""\` for conceptual diagrams/cases/infographics so generic building photos from Wikipedia don't override web study charts!).
- \`image_category\`: \`"CONCEPTUAL DIAGRAMS" | "PORTRAITS" | "MAPS" | "HISTORICAL DOCUMENTS" | "POLITICAL CARTOONS AND POSTERS"\`.

## 3. PLACEMENT & DENSITY
Pick 2 to 4 genuinely helpful visual moments (prefer fewer quality picks over filler). Never pick minor passing citations.
Include exact verbatim \`anchor_heading\` (without # or ==) and \`related_text\` (verbatim phrase from the paragraph) so the image sits cleanly below the right section.

## 4. OUTPUT FORMAT
Return ONLY a valid JSON array. Every object MUST include:
{
  "concept": "",
  "related_text": "",
  "anchor_heading": "",
  "visual_objective": "",
  "image_category": "CONCEPTUAL DIAGRAMS | PORTRAITS | MAPS | HISTORICAL DOCUMENTS | POLITICAL CARTOONS AND POSTERS",
  "primary_search_query": "",
  "alternative_search_queries": ["", ""],
  "wikipedia_title": "",
  "preferred_sources": ["DuckDuckGo", "Wikimedia Commons"],
  "placement_instruction": "",
  "academic_relevance": "",
  "historical_accuracy_requirements": [],
  "priority": "high"
}`;

function buildStage1UserPrompt(noteTitle: string, markdownBody: string, maxImages: number): string {
  const truncated =
    markdownBody.length > 14000
      ? `${markdownBody.slice(0, 14000)}\n\n[Note truncated for analysis]`
      : markdownBody;

  return [
    `Analyze the Obsidian note "${noteTitle}" and recommend at most ${maxImages} high-priority visual opportunities (fewer if the note has fewer genuinely visual concepts).`,
    "",
    "Note content:",
    "<<<NOTE>>>",
    truncated,
    "<<<END_NOTE>>>",
  ].join("\n");
}

function normalizePriority(val: unknown): VisualPriority {
  const lower = String(val ?? "").toLowerCase().trim();
  if (lower === "low") return "low";
  if (lower === "medium") return "medium";
  return "high";
}

function priorityRank(p: VisualPriority): number {
  if (p === "high") return 0;
  if (p === "medium") return 1;
  return 2;
}

function normalizeSuggestions(
  rawItems: unknown[],
  maxImages: number,
  markdownBody: string
): VisualConceptSuggestion[] {
  const parsed: VisualConceptSuggestion[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") continue;

    const concept = String(item.concept ?? "").trim();
    const relatedText = String(item.related_text ?? item.anchorSnippet ?? "").trim();
    const anchorHeading =
      typeof (item.anchor_heading ?? item.anchorHeading) === "string"
        ? String(item.anchor_heading ?? item.anchorHeading)
            .replace(/^#+\s*/, "")
            .replace(/==|\*\*/g, "")
            .trim()
        : undefined;
    const visualObjective = String(item.visual_objective ?? item.visualGoal ?? concept).trim();
    const imageCategory = String(item.image_category ?? "HISTORICAL PHOTOGRAPHS").trim();
    const primaryQuery = String(item.primary_search_query ?? "").trim();
    const altQueries = Array.isArray(item.alternative_search_queries)
      ? item.alternative_search_queries.map((q) => String(q).trim()).filter(Boolean)
      : [];
    const fallbackQueries = Array.isArray(item.searchQueries)
      ? item.searchQueries.map((q) => String(q).trim()).filter(Boolean)
      : [];

    const searchQueries = Array.from(
      new Set([primaryQuery, ...altQueries, ...fallbackQueries].filter(Boolean))
    ).slice(0, 3);

    if (!concept || searchQueries.length === 0) continue;

    const wikipediaTitle =
      typeof (item.wikipedia_title ?? item.wikipediaTitle) === "string"
        ? String(item.wikipedia_title ?? item.wikipediaTitle).trim()
        : undefined;
    const preferredSources = Array.isArray(item.preferred_sources)
      ? item.preferred_sources.map((s) => String(s).trim()).filter(Boolean)
      : ["Wikipedia", "Wikimedia Commons"];
    const placementInstruction = String(item.placement_instruction ?? "").trim();
    const academicRelevance = String(item.academic_relevance ?? item.reason ?? "").trim();
    const historicalAccuracyRequirements = Array.isArray(item.historical_accuracy_requirements)
      ? item.historical_accuracy_requirements.map((r) => String(r).trim()).filter(Boolean)
      : [];
    const priority = normalizePriority(item.priority);

    parsed.push({
      id: `vis-${i + 1}`,
      concept,
      relatedText,
      anchorHeading: anchorHeading || undefined,
      anchorSnippet: relatedText || undefined,
      wikipediaTitle: wikipediaTitle || undefined,
      visualObjective,
      imageCategory,
      primarySearchQuery: primaryQuery || searchQueries[0],
      alternativeSearchQueries: altQueries,
      searchQueries,
      preferredSources,
      placementInstruction,
      academicRelevance,
      historicalAccuracyRequirements,
      priority,
      caption: academicRelevance || concept,
      contextExcerpt: findContextExcerpt(markdownBody, anchorHeading, relatedText),
    });
  }

  return parsed
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority))
    .slice(0, maxImages);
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
  temperature = 0.25,
  systemInstruction?: string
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

    let disableThinking = /^gemini-2\.5-/i.test(model);
    let retriedWithoutThinking = false;

    while (true) {
      const generationConfig: Record<string, unknown> = {
        temperature,
        responseMimeType: "application/json",
      };
      if (disableThinking) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const payload: Record<string, unknown> = {
        contents: [{ parts }],
        generationConfig,
      };
      if (systemInstruction) {
        payload.systemInstruction = { parts: [{ text: systemInstruction }] };
      }

      const res = await http({
        url,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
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
      if (disableThinking && !retriedWithoutThinking && res.status === 400 && /thinking/i.test(errMsg)) {
        disableThinking = false;
        retriedWithoutThinking = true;
        continue;
      }

      lastError = `Gemini API error (${res.status}): ${errMsg}`;
      if (res.status !== 503 && res.status !== 429) {
        throw new Error(lastError);
      }
      break;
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
  userPrompt: string,
  systemPrompt: string,
  settings: VisualPluginSettings,
  http: HttpRequestFn
): Promise<string> {
  if (provider === "gemini") {
    return runGeminiRequest(
      apiKey,
      settings.geminiModel,
      [{ text: userPrompt }],
      http,
      0.25,
      systemPrompt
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
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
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

/**
 * Stage 1 — Academic Visual Researcher
 */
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

  const userPrompt = buildStage1UserPrompt(noteTitle, cleaned, settings.maxImagesPerNote);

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
      const rawText = await runProviderOnce(
        provider,
        apiKey,
        userPrompt,
        STAGE1_SYSTEM_INSTRUCTION,
        settings,
        http
      );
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

/**
 * Turns a highlighted paragraph or multi-sentence excerpt into 3 natural Google Image search queries
 * (diagram/flowchart/portrait-friendly, avoiding overly long prose strings).
 */
export async function distillSelectionToQueries(
  noteTitle: string,
  selectedText: string,
  settings: VisualPluginSettings,
  keys: DeviceApiKeys,
  http: HttpRequestFn
): Promise<string[]> {
  const order: AiProvider[] = Array.from(
    new Set<AiProvider>([settings.aiProvider, "gemini", "openrouter", "groq", "openai"])
  ).filter((p) => getActiveApiKey(p, keys).length > 0);

  if (order.length === 0) return [];

  const systemPrompt =
    "Convert highlighted study text into 3 concise, natural Google Images search queries (3 to 6 words each) that actually return diagrams, charts, infographics, PPT summary slides, or portraits for people. Return ONLY a JSON array of 3 strings.";
  const userPrompt = `Note topic: "${noteTitle}"\nHighlighted text:\n"""\n${selectedText.slice(0, 1200)}\n"""\nReturn a JSON array of 3 natural image search queries.`;

  for (const provider of order) {
    try {
      const rawText = await runProviderOnce(
        provider,
        getActiveApiKey(provider, keys),
        userPrompt,
        systemPrompt,
        settings,
        http
      );
      const parsed = extractJsonArray(rawText)
        .map((q) => String(q).trim())
        .filter((q) => q.length >= 3);
      if (parsed.length > 0) {
        return Array.from(new Set(parsed)).slice(0, 4);
      }
    } catch {
      // Try next configured provider
    }
  }
  return [];
}

export interface VisionRerankResult {
  candidates: ImageCandidate[];
  accepted: boolean;
  improvedCaption?: string;
  relevanceNote?: string;
  scoreBreakdown?: ScoreBreakdown;
}

const MIN_ACCEPT_SCORE = 65;

/**
 * Stage 2 — Academic Image Evaluator
 * Evaluates actual candidate thumbnails + metadata against the note excerpt, visual objective,
 * and historical accuracy requirements using the 100-point rubric + mandatory license gate.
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
        const thumbUrl = cand.thumbnailUrl || cand.url;
        const res = await http({
          url: thumbUrl,
          method: "GET",
          headers: { "Api-User-Agent": "VisualNoteIllustrator/1.4 (Obsidian Plugin)" },
        });
        if (
          res.status >= 200 &&
          res.status < 300 &&
          res.arrayBuffer.byteLength > 0 &&
          res.arrayBuffer.byteLength < 3_000_000
        ) {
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
      relevanceNote: "Could not load candidate thumbnails for Stage 2 evaluation.",
    };
  }

  const evaluatorSystem = [
    "ROLE: Academic Image Evaluator (Stage 2).",
    "You examine candidate images alongside their metadata and score them rigorously against the original study note paragraph and visual objective.",
    "",
    "SCORING RUBRIC (100 points total):",
    "- conceptual_relevance (0-30): Does it actually communicate the paragraph's argument/mechanism?",
    "- historical_accuracy (0-25): Are the person, event, era, geography, and historical accuracy requirements met?",
    "- source_credibility (0-20): Is the source authoritative/archival (Wikipedia/Wikimedia Commons/museum/archive)?",
    "- visual_clarity (0-15): Is the subject crisp, readable, and unambiguous?",
    "- resolution_usability (0-10): Suitable aspect ratio & resolution for digital study notes?",
    "",
    "MANDATORY LICENSING & QUALITY GATE (cannot be compensated by score):",
    "- Set license_eligible = false (and reject!) if reuse licensing is clearly restricted/watermarked/copyrighted stock, OR if the image is a generic flag, national emblem/seal (e.g. State Emblem of India), logo, blurry scan, misidentified person, or overly broad map.",
    "- Set bestIndex = -1 if NO candidate scores >= 65 AND passes license_eligible.",
    "- Never invent dates, identities, or sources. Base `caption` strictly on what the CHOSEN image actually depicts + its academic link to the note.",
  ].join("\n");

  const parts: Array<Record<string, unknown>> = [
    {
      text: [
        `Note title: "${noteTitle}"`,
        `Concept: ${suggestion.concept}`,
        `Category: ${suggestion.imageCategory}`,
        `Visual Objective: ${suggestion.visualObjective}`,
        suggestion.historicalAccuracyRequirements.length > 0
          ? `Historical accuracy requirements: ${suggestion.historicalAccuracyRequirements.join("; ")}`
          : "",
        `Original note paragraph / excerpt:\n"""\n${suggestion.contextExcerpt ?? suggestion.relatedText}\n"""`,
        "",
        'Return ONLY JSON: {"bestIndex": <candidate index or -1>, "orderedIndices": [<indices best to worst>], "license_eligible": <boolean>, "scores": {"conceptual_relevance": <0-30>, "historical_accuracy": <0-25>, "source_credibility": <0-20>, "visual_clarity": <0-15>, "resolution_usability": <0-10>, "total": <0-100>}, "improvedCaption": "<concise 1-sentence study caption grounded in the chosen image>", "relevanceNote": "<1-sentence evaluation summary>"}',
        "",
        "Candidates:",
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];

  for (const item of valid) {
    const metaBits = [
      `${item.cand.source}`,
      item.cand.width && item.cand.height ? `${item.cand.width}x${item.cand.height}` : "",
      item.cand.license ? `License: ${item.cand.license}` : "",
    ]
      .filter(Boolean)
      .join(" | ");
    parts.push({
      text: `\nCandidate [${item.idx}] (${metaBits}): "${item.cand.title}"${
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
      0.15,
      evaluatorSystem
    );
    const parsed = extractJsonObject(raw);
    if (!parsed) return { candidates, accepted: false };

    const bestIndex = typeof parsed.bestIndex === "number" ? parsed.bestIndex : -1;
    const licenseEligible = parsed.license_eligible !== false;
    const rawScores = (parsed.scores ?? {}) as Record<string, unknown>;

    const conceptualRelevance = clampScore(rawScores.conceptual_relevance, 30);
    const historicalAccuracy = clampScore(rawScores.historical_accuracy, 25);
    const sourceCredibility = clampScore(rawScores.source_credibility, 20);
    const visualClarity = clampScore(rawScores.visual_clarity, 15);
    const resolutionUsability = clampScore(rawScores.resolution_usability, 10);
    const computedTotal =
      conceptualRelevance +
      historicalAccuracy +
      sourceCredibility +
      visualClarity +
      resolutionUsability;
    const total =
      typeof rawScores.total === "number" && rawScores.total > 0
        ? Math.min(100, Math.round(rawScores.total))
        : computedTotal;

    const scoreBreakdown: ScoreBreakdown = {
      conceptualRelevance,
      historicalAccuracy,
      sourceCredibility,
      visualClarity,
      resolutionUsability,
      total,
      licenseEligible,
    };

    const orderedRaw = Array.isArray(parsed.orderedIndices)
      ? parsed.orderedIndices.filter(
          (n): n is number => typeof n === "number" && n >= 0 && n < candidates.length
        )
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

    const accepted =
      bestIndex >= 0 && licenseEligible && (total === 0 || total >= MIN_ACCEPT_SCORE);

    return {
      candidates: reordered,
      accepted,
      improvedCaption:
        typeof parsed.improvedCaption === "string" && parsed.improvedCaption.trim()
          ? parsed.improvedCaption.trim()
          : undefined,
      relevanceNote:
        typeof parsed.relevanceNote === "string" && parsed.relevanceNote.trim()
          ? parsed.relevanceNote.trim()
          : undefined,
      scoreBreakdown,
    };
  } catch {
    return { candidates, accepted: true };
  }
}

function clampScore(val: unknown, max: number): number {
  if (typeof val !== "number" || Number.isNaN(val)) return 0;
  return Math.max(0, Math.min(max, Math.round(val)));
}
