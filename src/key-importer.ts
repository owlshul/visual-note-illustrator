import type { App } from "obsidian";
import type { AiProvider, DeviceApiKeys } from "./types";

export interface ImportedKeysResult {
  keys: Partial<DeviceApiKeys>;
  preferredProvider?: AiProvider;
  models: Partial<Record<AiProvider, string>>;
  sources: string[];
}

interface PlatoConfigShape {
  selectedProvider?: string;
  apiKeys?: Record<string, string>;
  selectedModels?: Record<string, string>;
}

const VALID_PROVIDERS: AiProvider[] = ["gemini", "openrouter", "groq", "openai"];

function isAiProvider(val: unknown): val is AiProvider {
  return typeof val === "string" && (VALID_PROVIDERS as string[]).includes(val);
}

/**
 * Reads API keys from Obsidian's installed Plato Reader plugin (works on both Mac & iPad)
 * and, when running on desktop, also checks ~/.config/PlatoReader/config.json and
 * Central_Auth_Vault/api_keys.env. Never persists imported secrets into synced data.json.
 */
export async function discoverSharedApiKeys(app: App): Promise<ImportedKeysResult> {
  const result: ImportedKeysResult = {
    keys: {},
    models: {},
    sources: [],
  };

  // 1. Cross-platform (Mac & iPad): read .obsidian/plugins/plato-reader/data.json
  const platoPluginDataPath = `${app.vault.configDir}/plugins/plato-reader/data.json`;
  try {
    if (await app.vault.adapter.exists(platoPluginDataPath)) {
      const raw = await app.vault.adapter.read(platoPluginDataPath);
      const parsed = JSON.parse(raw) as PlatoConfigShape;
      let foundAny = false;

      if (parsed.apiKeys) {
        if (parsed.apiKeys.gemini?.trim()) {
          result.keys.geminiApiKey = parsed.apiKeys.gemini.trim();
          foundAny = true;
        }
        if (parsed.apiKeys.openrouter?.trim()) {
          result.keys.openrouterApiKey = parsed.apiKeys.openrouter.trim();
          foundAny = true;
        }
        if (parsed.apiKeys.groq?.trim()) {
          result.keys.groqApiKey = parsed.apiKeys.groq.trim();
          foundAny = true;
        }
        if (parsed.apiKeys.openai?.trim()) {
          result.keys.openaiApiKey = parsed.apiKeys.openai.trim();
          foundAny = true;
        }
      }

      if (parsed.selectedModels) {
        for (const p of VALID_PROVIDERS) {
          const m = parsed.selectedModels[p]?.trim();
          if (m) result.models[p] = m;
        }
      }

      if (isAiProvider(parsed.selectedProvider)) {
        result.preferredProvider = parsed.selectedProvider;
      }

      if (foundAny) {
        result.sources.push("Plato Reader (Obsidian)");
      }
    }
  } catch {
    // Non-fatal if plato-reader is not installed or unreadable
  }

  // 2. Desktop fallback: ~/.config/PlatoReader/config.json & Central_Auth_Vault/api_keys.env
  try {
    if (typeof process !== "undefined" && process.versions?.node) {
      const req = (globalThis as { require?: NodeRequire }).require;
      if (req) {
        const fs = req("fs") as typeof import("fs");
        const os = req("os") as typeof import("os");
        const path = req("path") as typeof import("path");
        const home = os.homedir();

        const desktopPaths = [
          path.join(home, ".config", "PlatoReader", "config.json"),
          path.join(home, "Library", "Application Support", "PlatoReader", "config.json"),
        ];

        for (const cfgPath of desktopPaths) {
          if (!fs.existsSync(cfgPath)) continue;
          const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as PlatoConfigShape;
          let added = false;
          if (parsed.apiKeys) {
            if (!result.keys.geminiApiKey && parsed.apiKeys.gemini?.trim()) {
              result.keys.geminiApiKey = parsed.apiKeys.gemini.trim();
              added = true;
            }
            if (!result.keys.openrouterApiKey && parsed.apiKeys.openrouter?.trim()) {
              result.keys.openrouterApiKey = parsed.apiKeys.openrouter.trim();
              added = true;
            }
            if (!result.keys.groqApiKey && parsed.apiKeys.groq?.trim()) {
              result.keys.groqApiKey = parsed.apiKeys.groq.trim();
              added = true;
            }
            if (!result.keys.openaiApiKey && parsed.apiKeys.openai?.trim()) {
              result.keys.openaiApiKey = parsed.apiKeys.openai.trim();
              added = true;
            }
          }
          if (!result.preferredProvider && isAiProvider(parsed.selectedProvider)) {
            result.preferredProvider = parsed.selectedProvider;
          }
          if (added) {
            result.sources.push("PlatoReader Desktop");
          }
        }

        const envPaths = [
          path.join(home, "Downloads", "Code Projects", "Central_Auth_Vault", "api_keys.env"),
          path.join(home, ".config", "Central_Auth_Vault", "api_keys.env"),
        ];
        for (const envPath of envPaths) {
          if (!fs.existsSync(envPath)) continue;
          const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
          let added = false;
          for (const rawLine of lines) {
            const m = rawLine.trim().match(/^([A-Za-z0-9_]+)=(.+)$/);
            if (!m) continue;
            const k = m[1];
            const v = m[2].replace(/^["'\s]+|["'\s]+$/g, "");
            if (!v) continue;
            if (k === "GEMINI_API_KEY" && !result.keys.geminiApiKey) {
              result.keys.geminiApiKey = v;
              added = true;
            } else if (k === "OPENROUTER_API_KEY" && !result.keys.openrouterApiKey) {
              result.keys.openrouterApiKey = v;
              added = true;
            } else if (k === "GROQ_API_KEY" && !result.keys.groqApiKey) {
              result.keys.groqApiKey = v;
              added = true;
            } else if (k === "OPENAI_API_KEY" && !result.keys.openaiApiKey) {
              result.keys.openaiApiKey = v;
              added = true;
            } else if (k === "SERPER_API_KEY" && !result.keys.serperApiKey) {
              result.keys.serperApiKey = v;
              added = true;
            } else if (k === "BRAVE_API_KEY" && !result.keys.braveApiKey) {
              result.keys.braveApiKey = v;
              added = true;
            }
          }
          if (added) {
            result.sources.push("Central_Auth_Vault");
          }
        }
      }
    }
  } catch {
    // Desktop optional lookup failure is non-fatal
  }

  return result;
}

export function mergeKeysWithShared(
  manualKeys: DeviceApiKeys,
  shared: Partial<DeviceApiKeys>
): DeviceApiKeys {
  return {
    geminiApiKey: manualKeys.geminiApiKey.trim() || shared.geminiApiKey?.trim() || "",
    groqApiKey: manualKeys.groqApiKey.trim() || shared.groqApiKey?.trim() || "",
    openrouterApiKey:
      manualKeys.openrouterApiKey.trim() || shared.openrouterApiKey?.trim() || "",
    openaiApiKey: manualKeys.openaiApiKey.trim() || shared.openaiApiKey?.trim() || "",
    serperApiKey: manualKeys.serperApiKey.trim() || shared.serperApiKey?.trim() || "",
    braveApiKey: manualKeys.braveApiKey.trim() || shared.braveApiKey?.trim() || "",
  };
}
