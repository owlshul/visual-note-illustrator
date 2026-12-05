import { App, PluginSettingTab, Setting } from "obsidian";
import { discoverSharedApiKeys, mergeKeysWithShared } from "./key-importer";
import type VisualNoteIllustratorPlugin from "./main";
import type { AiProvider, ImageEmbedMode } from "./types";

export class VisualNoteIllustratorSettingTab extends PluginSettingTab {
  private readonly plugin: VisualNoteIllustratorPlugin;

  constructor(app: App, plugin: VisualNoteIllustratorPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Visual Note Illustrator" });

    const sharedBanner = containerEl.createDiv({ cls: "vni-shared-banner" });
    sharedBanner.setText("Checking shared keys from Plato Reader & local apps...");
    void discoverSharedApiKeys(this.app).then((shared) => {
      const merged = mergeKeysWithShared(this.plugin.keys, shared.keys);
      const activeProviders = [
        merged.geminiApiKey ? "Gemini" : null,
        merged.openrouterApiKey ? "OpenRouter" : null,
        merged.groqApiKey ? "Groq" : null,
        merged.openaiApiKey ? "OpenAI" : null,
      ].filter(Boolean);
      if (shared.sources.length > 0 && activeProviders.length > 0) {
        sharedBanner.setText(
          `Shared keys active from ${shared.sources.join(", ")}: ${activeProviders.join(", ")}`
        );
      } else if (activeProviders.length > 0) {
        sharedBanner.setText(`Configured keys: ${activeProviders.join(", ")}`);
      } else {
        sharedBanner.setText(
          "No shared keys detected yet. Paste a Gemini/OpenRouter/Groq key below or configure Plato Reader."
        );
      }
    });

    containerEl.createEl("h3", { text: "AI Brain" });

    new Setting(containerEl)
      .setName("Use API keys from Plato Reader / other installed apps")
      .setDesc(
        "Automatically reuses keys from Plato Reader (Mac & iPad) and desktop config when left blank below."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.useSharedAppKeys)
          .onChange(async (val) => {
            this.plugin.settings.useSharedAppKeys = val;
            await this.plugin.saveSettings();
            this.display();
          })
      );

    new Setting(containerEl)
      .setName("Extra Vision re-ranking (uses more API calls)")
      .setDesc(
        "Off by default for speed & 5x lower API usage (1 call per note). Turn on only if you want AI to inspect every thumbnail."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableVisionVerification)
          .onChange(async (val) => {
            this.plugin.settings.enableVisionVerification = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("AI provider")
      .setDesc("Analyzes your note to pick key concepts, search queries, and captions (falls back automatically if busy).")
      .addDropdown((drop) =>
        drop
          .addOption("gemini", "Google Gemini (Recommended)")
          .addOption("openrouter", "OpenRouter (Free models available)")
          .addOption("groq", "Groq")
          .addOption("openai", "OpenAI")
          .setValue(this.plugin.settings.aiProvider)
          .onChange(async (value) => {
            this.plugin.settings.aiProvider = value as AiProvider;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Gemini API key (optional override)")
      .setDesc("Leave blank to reuse Plato Reader's key automatically.")
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text
          .setPlaceholder("Using shared key if configured")
          .setValue(this.plugin.keys.geminiApiKey)
          .onChange(async (val) => {
            this.plugin.keys.geminiApiKey = val.trim();
            this.plugin.saveKeys();
          });
      });

    new Setting(containerEl)
      .setName("Gemini model")
      .addText((text) =>
        text
          .setPlaceholder("gemini-2.5-flash")
          .setValue(this.plugin.settings.geminiModel)
          .onChange(async (val) => {
            this.plugin.settings.geminiModel = val.trim() || "gemini-2.5-flash";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("OpenRouter API key (optional override)")
      .setDesc("Leave blank to reuse Plato Reader's key automatically.")
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text
          .setPlaceholder("Using shared key if configured")
          .setValue(this.plugin.keys.openrouterApiKey)
          .onChange(async (val) => {
            this.plugin.keys.openrouterApiKey = val.trim();
            this.plugin.saveKeys();
          });
      });

    new Setting(containerEl)
      .setName("Groq API key (optional override)")
      .setDesc("Leave blank to reuse Plato Reader's key automatically.")
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text
          .setPlaceholder("Using shared key if configured")
          .setValue(this.plugin.keys.groqApiKey)
          .onChange(async (val) => {
            this.plugin.keys.groqApiKey = val.trim();
            this.plugin.saveKeys();
          });
      });

    new Setting(containerEl)
      .setName("OpenAI API key (optional override)")
      .setDesc("Leave blank to reuse Plato Reader's key automatically.")
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text
          .setPlaceholder("Using shared key if configured")
          .setValue(this.plugin.keys.openaiApiKey)
          .onChange(async (val) => {
            this.plugin.keys.openaiApiKey = val.trim();
            this.plugin.saveKeys();
          });
      });

    containerEl.createEl("h3", { text: "Image Search Providers" });

    new Setting(containerEl)
      .setName("Wikipedia Lead Images (Free, no key)")
      .setDesc("Best for thinkers, historical figures, treaties, monuments, and events.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableWikipedia)
          .onChange(async (val) => {
            this.plugin.settings.enableWikipedia = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Wikimedia Commons (Free, no key)")
      .setDesc("Diagrams, maps, historical archives, and educational illustrations.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableWikimedia)
          .onChange(async (val) => {
            this.plugin.settings.enableWikimedia = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("DuckDuckGo / Bing Web Images (Free, no key)")
      .setDesc("Lightweight HTTP web image search (great for informal notes, charts, & contemporary visuals).")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableDuckDuckGo)
          .onChange(async (val) => {
            this.plugin.settings.enableDuckDuckGo = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Openverse Creative Commons (Free, no key)")
      .setDesc("Millions of open-licensed photos and museum images.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableOpenverse)
          .onChange(async (val) => {
            this.plugin.settings.enableOpenverse = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Serper Google Images (2,500 free, no credit card)")
      .setDesc("Real Google Images JSON API from serper.dev. Works on both MacBook and iPad.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableSerper)
          .onChange(async (val) => {
            this.plugin.settings.enableSerper = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Serper API key (Optional)")
      .setDesc("Get a free 2,500-query key at serper.dev (stored only on this device).")
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text
          .setPlaceholder("Serper API key...")
          .setValue(this.plugin.keys.serperApiKey)
          .onChange(async (val) => {
            this.plugin.keys.serperApiKey = val.trim();
            this.plugin.saveKeys();
          });
      });

    new Setting(containerEl)
      .setName("SearXNG (Self-hosted, unlimited free)")
      .setDesc("Enable when pointing to your own SearXNG instance URL below.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableSearxng)
          .onChange(async (val) => {
            this.plugin.settings.enableSearxng = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("SearXNG base URL")
      .setDesc("Example: https://your-searxng.onrender.com (must have JSON format enabled).")
      .addText((text) =>
        text
          .setPlaceholder("https://your-searxng-instance")
          .setValue(this.plugin.settings.searxngUrl)
          .onChange(async (val) => {
            this.plugin.settings.searxngUrl = val.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Brave Image Search (Optional)")
      .setDesc("Enable when you add a Brave Search API key below.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableBrave)
          .onChange(async (val) => {
            this.plugin.settings.enableBrave = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Brave Search API key (Optional)")
      .setDesc("Stored only on this device.")
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text
          .setPlaceholder("BSA...")
          .setValue(this.plugin.keys.braveApiKey)
          .onChange(async (val) => {
            this.plugin.keys.braveApiKey = val.trim();
            this.plugin.saveKeys();
          });
      });

    containerEl.createEl("h3", { text: "Image Placement & Sizing" });

    new Setting(containerEl)
      .setName("Max images per note")
      .setDesc("How many visual concepts AI should pick per run (1–8).")
      .addSlider((slider) =>
        slider
          .setLimits(1, 8, 1)
          .setValue(this.plugin.settings.maxImagesPerNote)
          .setDynamicTooltip()
          .onChange(async (val) => {
            this.plugin.settings.maxImagesPerNote = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default image width (px)")
      .setDesc("Keeps images compact and study-friendly (e.g. 420px).")
      .addDropdown((drop) =>
        drop
          .addOption("300", "300px (Compact)")
          .addOption("360", "360px")
          .addOption("420", "420px (Balanced)")
          .addOption("500", "500px")
          .setValue(String(this.plugin.settings.imageWidthPx))
          .onChange(async (val) => {
            this.plugin.settings.imageWidthPx = Number(val) || 420;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show floating 'Images' pill when selecting text")
      .setDesc(
        "Highlight any heading or phrase to pop up an Images button (right beside Explain) that opens Google Images in the sidebar."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableSelectionPill)
          .onChange(async (val) => {
            this.plugin.settings.enableSelectionPill = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Quick search suffix word")
      .setDesc("Word appended when searching highlighted text in Google Images (e.g. visual, diagram, illustration). Leave blank for exact text.")
      .addText((text) =>
        text
          .setPlaceholder("visual")
          .setValue(this.plugin.settings.quickSearchSuffix)
          .onChange(async (val) => {
            this.plugin.settings.quickSearchSuffix = val.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Quick search tag chips")
      .setDesc("Comma-separated tags shown at the top of the Google sidebar (e.g. visual, diagram, UPSC).")
      .addText((text) =>
        text
          .setPlaceholder("visual, diagram, flowchart, portrait, UPSC")
          .setValue(this.plugin.settings.quickSearchTags.join(", "))
          .onChange(async (val) => {
            const parsed = val
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean);
            this.plugin.settings.quickSearchTags = parsed;
            await this.plugin.saveSettings();
            this.plugin.refreshSidebarTags();
          })
      );

    new Setting(containerEl)
      .setName("Google AI Mode prompt tags")
      .setDesc("One per line as 'Label: prompt text'. Clicking a tag in AI Mode appends or removes its prompt.")
      .addTextArea((area) => {
        area.inputEl.rows = 5;
        area.inputEl.style.width = "100%";
        area
          .setPlaceholder("ELI5: explain simply like I am 5\nExamples: illustrate with concrete examples")
          .setValue(
            this.plugin.settings.aiModePromptTags
              .map((t) => `${t.label}: ${t.prompt}`)
              .join("\n")
          )
          .onChange(async (val) => {
            const parsed = val
              .split(/\r?\n/)
              .map((line) => {
                const idx = line.indexOf(":");
                if (idx <= 0) return null;
                const label = line.slice(0, idx).trim();
                const prompt = line.slice(idx + 1).trim();
                return label && prompt ? { label, prompt } : null;
              })
              .filter((x): x is { label: string; prompt: string } => x !== null);
            this.plugin.settings.aiModePromptTags = parsed;
            await this.plugin.saveSettings();
            this.plugin.refreshSidebarTags();
          });
      });

    new Setting(containerEl)
      .setName("Insert all candidates as swipeable slideshow")
      .setDesc(
        "Embeds all found image choices into a compact gallery card with Next/Prev buttons & iPad swipe so you can browse alternates anytime."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.embedAsGallery)
          .onChange(async (val) => {
            this.plugin.settings.embedAsGallery = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Image storage mode")
      .setDesc(
        "URL-only embeds images directly with zero vault storage (needs internet). Switch to Download if you want local offline copies."
      )
      .addDropdown((drop) =>
        drop
          .addOption("url", "Embed image URLs directly (Zero storage)")
          .addOption("download", "Download images to vault (Works offline)")
          .setValue(this.plugin.settings.imageEmbedMode)
          .onChange(async (val) => {
            this.plugin.settings.imageEmbedMode = val as ImageEmbedMode;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Local attachments folder")
      .setDesc("Only used when Image storage mode is set to Download.")
      .addText((text) =>
        text
          .setPlaceholder("attachments/visuals")
          .setValue(this.plugin.settings.attachmentsFolder)
          .onChange(async (val) => {
            this.plugin.settings.attachmentsFolder =
              val.trim().replace(/^\/+|\/+$/g, "") || "attachments/visuals";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Add italic captions below images")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.includeCaptions)
          .onChange(async (val) => {
            this.plugin.settings.includeCaptions = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Include clickable source website link")
      .setDesc("Adds a [Source ↗] link under each embedded image so you can open the webpage to read more.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.includeSourceLinks)
          .onChange(async (val) => {
            this.plugin.settings.includeSourceLinks = val;
            await this.plugin.saveSettings();
          })
      );
  }
}
