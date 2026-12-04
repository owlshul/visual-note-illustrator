export type AiProvider = "gemini" | "groq" | "openrouter";

export interface VisualPluginSettings {
  aiProvider: AiProvider;
  geminiModel: string;
  groqModel: string;
  openrouterModel: string;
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
  geminiModel: "gemini-2.5-flash",
  groqModel: "llama-3.3-70b-versatile",
  openrouterModel: "openrouter/free",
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
  braveApiKey: string;
}

export const DEFAULT_KEYS: DeviceApiKeys = {
  geminiApiKey: "",
  groqApiKey: "",
  openrouterApiKey: "",
  braveApiKey: "",
};

export interface VisualConceptSuggestion {
  id: string;
  concept: string;
  /** Heading text (without #) or exact line snippet to place the image right below */
  anchorHeading?: string;
  anchorSnippet?: string;
  searchQueries: string[];
  caption: string;
  reason: string;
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
  attribution?: string;
}

export interface PlannedVisualItem {
  suggestion: VisualConceptSuggestion;
  candidates: ImageCandidate[];
  selectedIndex: number;
  enabled: boolean;
  caption: string;
  widthPx: number;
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
