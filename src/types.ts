export type AiProvider = "gemini" | "openrouter" | "groq" | "openai";

export interface VisualPluginSettings {
  aiProvider: AiProvider;
  useSharedAppKeys: boolean;
  geminiModel: string;
  groqModel: string;
  openrouterModel: string;
  openaiModel: string;
  maxImagesPerNote: number;
  imageWidthPx: number;
  attachmentsFolder: string;
  includeCaptions: boolean;
  captionPrefix: string;
  enableWikipedia: boolean;
  enableWikimedia: boolean;
  enableOpenverse: boolean;
  enableBrave: boolean;
}

export const DEFAULT_SETTINGS: VisualPluginSettings = {
  aiProvider: "gemini",
  useSharedAppKeys: true,
  geminiModel: "gemini-2.5-flash",
  groqModel: "llama-3.3-70b-versatile",
  openrouterModel: "openrouter/free",
  openaiModel: "gpt-4o-mini",
  maxImagesPerNote: 4,
  imageWidthPx: 420,
  attachmentsFolder: "attachments/visuals",
  includeCaptions: true,
  captionPrefix: "Figure:",
  enableWikipedia: true,
  enableWikimedia: true,
  enableOpenverse: true,
  enableBrave: false,
};

export interface DeviceApiKeys {
  geminiApiKey: string;
  groqApiKey: string;
  openrouterApiKey: string;
  openaiApiKey: string;
  braveApiKey: string;
}

export const DEFAULT_KEYS: DeviceApiKeys = {
  geminiApiKey: "",
  groqApiKey: "",
  openrouterApiKey: "",
  openaiApiKey: "",
  braveApiKey: "",
};

export interface VisualConceptSuggestion {
  id: string;
  concept: string;
  /** Heading text (without #) or exact line snippet to place the image right below */
  anchorHeading?: string;
  anchorSnippet?: string;
  /** Exact Wikipedia article title if applicable (e.g. "Magna Carta") */
  wikipediaTitle?: string;
  /** What the ideal image should depict (e.g. diagram, primary manuscript, painting) */
  visualGoal: string;
  /** What generic clutter to avoid (e.g. flags, logos, blank maps) */
  avoid?: string;
  searchQueries: string[];
  caption: string;
  reason: string;
  /** Surrounding excerpt from the note used for relevance judging */
  contextExcerpt?: string;
}

export type ImageSourceName = "Wikipedia" | "Wikimedia" | "Openverse" | "Brave";

export interface ImageCandidate {
  url: string;
  thumbnailUrl: string;
  title: string;
  source: ImageSourceName;
  width: number;
  height: number;
  mime?: string;
  description?: string;
  attribution?: string;
}

export interface PlannedVisualItem {
  suggestion: VisualConceptSuggestion;
  candidates: ImageCandidate[];
  selectedIndex: number;
  enabled: boolean;
  caption: string;
  widthPx: number;
  relevanceNote?: string;
}

export interface HttpResponseData {
  status: number;
  text: string;
  json: unknown;
  arrayBuffer: ArrayBuffer;
}

export type HttpRequestFn = (params: {
  url: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
}) => Promise<HttpResponseData>;
