# Visual Note Illustrator (Obsidian Plugin)

AI-powered visual learning plugin for **MacBook and iPad**:
1. Reads your current Markdown note using **Gemini**, **Groq**, or **OpenRouter**.
2. Identifies key visual concepts (thinkers, events, maps, monuments, diagrams) and writes concise study captions.
3. Searches free image APIs (**Wikipedia**, **Wikimedia Commons**, **Openverse**, plus optional **Brave Image Search**).
4. Lets you preview & swap images in a modal (or auto-insert in 1 click), downloads them locally into your vault (`attachments/visuals/`), and embeds them neatly sized with captions.

## Security
API keys are stored strictly in device-local storage (`app.saveLocalStorage`) and are never written to synced settings or committed to GitHub.
