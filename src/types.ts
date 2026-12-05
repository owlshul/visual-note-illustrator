export type AiProvider = "gemini" | "openrouter" | "groq" | "openai";
export type ImageEmbedMode = "url" | "download";

export interface AiModePromptTag {
  label: string;
  prompt: string;
}

export interface VisualPluginSettings {
  aiProvider: AiProvider;
  useSharedAppKeys: boolean;
  enableVisionVerification: boolean;
  geminiModel: string;
  groqModel: string;
  openrouterModel: string;
  openaiModel: string;
  maxImagesPerNote: number;
  imageWidthPx: number;
  imageEmbedMode: ImageEmbedMode;
  embedAsGallery: boolean;
  enableSelectionPill: boolean;
  quickSearchSuffix: string;
  quickSearchTags: string[];
  aiModePromptTags: AiModePromptTag[];
  attachmentsFolder: string;
  includeCaptions: boolean;
  includeSourceLinks: boolean;
  captionPrefix: string;
  enableWikipedia: boolean;
  enableWikimedia: boolean;
  enableDuckDuckGo: boolean;
  enableOpenverse: boolean;
  enableSerper: boolean;
  enableSearxng: boolean;
  searxngUrl: string;
  enableBrave: boolean;
}

export const DEFAULT_SETTINGS: VisualPluginSettings = {
  aiProvider: "gemini",
  useSharedAppKeys: true,
  enableVisionVerification: false,
  geminiModel: "gemini-2.5-flash",
  groqModel: "llama-3.3-70b-versatile",
  openrouterModel: "openrouter/free",
  openaiModel: "gpt-4o-mini",
  maxImagesPerNote: 4,
  imageWidthPx: 420,
  imageEmbedMode: "url",
  embedAsGallery: true,
  enableSelectionPill: true,
  quickSearchSuffix: "visual",
  quickSearchTags: ["visual", "diagram", "flowchart", "portrait", "UPSC"],
  aiModePromptTags: [
    { label: "ELI5", prompt: "explain simply like I am 5 with intuitive analogies" },
    { label: "Examples", prompt: "illustrate with concrete real-world examples and case studies" },
    { label: "Compare", prompt: "compare key points and differences clearly" },
    { label: "UPSC", prompt: "explain for UPSC Mains with key articles and scholars" },
    { label: "Bullets", prompt: "summarize in crisp high-yield bullet points" },
  ],
  attachmentsFolder: "attachments/visuals",
  includeCaptions: true,
  includeSourceLinks: true,
  captionPrefix: "Figure:",
  enableWikipedia: true,
  enableWikimedia: true,
  enableDuckDuckGo: true,
  enableOpenverse: true,
  enableSerper: true,
  enableSearxng: false,
  searxngUrl: "",
  enableBrave: false,
};

export interface DeviceApiKeys {
  geminiApiKey: string;
  groqApiKey: string;
  openrouterApiKey: string;
  openaiApiKey: string;
  serperApiKey: string;
  braveApiKey: string;
}

export const DEFAULT_KEYS: DeviceApiKeys = {
  geminiApiKey: "",
  groqApiKey: "",
  openrouterApiKey: "",
  openaiApiKey: "",
  serperApiKey: "",
  braveApiKey: "",
};

export type VisualCategory =
  | "HISTORICAL PHOTOGRAPHS"
  | "PORTRAITS"
  | "HISTORICAL DOCUMENTS"
  | "MAPS"
  | "POLITICAL CARTOONS AND POSTERS"
  | "CONCEPTUAL DIAGRAMS"
  | "CONTEMPORARY PHOTOGRAPHS";

export type VisualPriority = "high" | "medium" | "low";

export interface VisualConceptSuggestion {
  id: string;
  concept: string;
  relatedText: string;
  /** Heading text (without #) or exact line snippet to place the image right below */
  anchorHeading?: string;
  anchorSnippet?: string;
  /** Exact Wikipedia article title if applicable (e.g. "Magna Carta") */
  wikipediaTitle?: string;
  /** What the ideal image must communicate (Visual Research Stage 1) */
  visualObjective: string;
  imageCategory: string;
  primarySearchQuery: string;
  alternativeSearchQueries: string[];
  searchQueries: string[];
  preferredSources: string[];
  placementInstruction: string;
  academicRelevance: string;
  historicalAccuracyRequirements: string[];
  priority: VisualPriority;
  caption: string;
  /** Surrounding excerpt from the note used for Stage 2 evaluation */
  contextExcerpt?: string;
}

export type ImageSourceName =
  | "Wikipedia"
  | "Wikimedia"
  | "DuckDuckGo"
  | "Openverse"
  | "Serper"
  | "SearXNG"
  | "Brave";

export interface ImageCandidate {
  url: string;
  thumbnailUrl: string;
  title: string;
  source: ImageSourceName;
  sourcePageUrl?: string;
  width: number;
  height: number;
  mime?: string;
  description?: string;
  license?: string;
  attribution?: string;
}

export interface ScoreBreakdown {
  conceptualRelevance: number; // /30
  historicalAccuracy: number; // /25
  sourceCredibility: number; // /20
  visualClarity: number; // /15
  resolutionUsability: number; // /10
  total: number; // /100
  licenseEligible: boolean;
}

export interface GallerySlide {
  url: string;
  thumbnailUrl?: string;
  sourcePageUrl?: string;
  source?: string;
  title?: string;
}

export interface VisualGalleryData {
  concept: string;
  caption?: string;
  widthPx: number;
  activeIndex: number;
  includeSourceLinks?: boolean;
  slides: GallerySlide[];
}

export interface PlannedVisualItem {
  suggestion: VisualConceptSuggestion;
  candidates: ImageCandidate[];
  selectedIndex: number;
  enabled: boolean;
  caption: string;
  widthPx: number;
  relevanceNote?: string;
  evaluationScore?: ScoreBreakdown;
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
