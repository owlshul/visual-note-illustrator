import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  inferExtensionFromUrlOrMime,
  insertVisualsIntoMarkdown,
  slugifyFilename,
} from "../src/inserter.ts";
import {
  cleanExtractedAiModeText,
  cleanSelectionQuery,
  hasQueryFragment,
  toggleQueryFragment,
} from "../src/selection-pill.ts";

describe("inserter", () => {
  it("inserts sized embeds with captions below matching headings and snippets", () => {
    const md = [
      "---",
      "title: Social Contract",
      "---",
      "",
      "### 1. Thomas Hobbes",
      "Hobbes argued that in the state of nature, life is solitary, poor, nasty, brutish, and short.",
      "",
      "### 2. John Locke",
      "- Locke emphasized natural rights: life, liberty, and property.",
      "- Government exists by consent.",
      "",
      "### 3. Conclusion",
      "Social contract theory shaped modern constitutionalism.",
    ].join("\n");

    const res = insertVisualsIntoMarkdown(md, [
      {
        anchorHeading: "1. Thomas Hobbes",
        vaultImagePath: "attachments/visuals/social-contract/01-hobbes.jpg",
        widthPx: 420,
        caption: "Frontispiece of Leviathan (1651).",
        captionPrefix: "Figure:",
        includeCaptions: true,
      },
      {
        anchorSnippet: "Locke emphasized natural rights",
        vaultImagePath: "attachments/visuals/social-contract/02-locke.jpg",
        widthPx: 360,
        caption: "Portrait of John Locke.",
        captionPrefix: "Figure:",
        includeCaptions: true,
      },
    ]);

    assert.equal(res.insertedCount, 2);
    assert.ok(
      res.content.includes(
        "> ![[attachments/visuals/social-contract/01-hobbes.jpg|420]]\n> *Figure: Frontispiece of Leviathan (1651).*"
      )
    );
    assert.ok(
      res.content.includes(
        "- Government exists by consent.\n\n> ![[attachments/visuals/social-contract/02-locke.jpg|360]]\n> *Figure: Portrait of John Locke.*"
      )
    );
  });

  it("does not duplicate an image already present in the note", () => {
    const md = "### Hobbes\n\n> ![[attachments/visuals/note/01-hobbes.jpg|420]]\n";
    const res = insertVisualsIntoMarkdown(md, [
      {
        anchorHeading: "Hobbes",
        vaultImagePath: "attachments/visuals/note/01-hobbes.jpg",
        widthPx: 420,
        includeCaptions: false,
      },
    ]);
    assert.equal(res.insertedCount, 0);
    assert.equal(res.content, md);
  });

  it("matches Obsidian highlighted bold headings like ## ==**Heading**==", () => {
    const md = "## ==**The Evolution of Constitutionalism**==\nIntro paragraph.\n";
    const res = insertVisualsIntoMarkdown(md, [
      {
        anchorHeading: "The Evolution of Constitutionalism",
        vaultImagePath: "attachments/visuals/const/01-magna-carta.jpg",
        widthPx: 420,
        includeCaptions: false,
      },
    ]);
    assert.equal(res.insertedCount, 1);
    assert.ok(res.content.includes("Intro paragraph.\n\n> ![[attachments/visuals/const/01-magna-carta.jpg|420]]"));
  });

  it("matches headings followed by --- dividers, bold subheadings, fuzzy snippets, and includes source links", () => {
    const md = [
      "---",
      "",
      "### **Medieval Developments**",
      "",
      "---",
      "",
      "The **Magna Carta (1215)** limited royal authority and established that kings are bound by law.",
      "",
      "**Asymmetrical Federalism**",
      "India uses special provisions like Article 371 to accommodate regional diversity.",
      "",
      "| Provision | Region |",
      "| --- | --- |",
      "| 371A | Nagaland |",
      "",
      "### Conclusion",
      "End of note.",
    ].join("\n");

    const res = insertVisualsIntoMarkdown(md, [
      {
        concept: "Magna Carta",
        anchorHeading: "Medieval Developments",
        anchorSnippet: "The Magna Carta (1215) limited royal power—establishing rule of law",
        vaultImagePath: "attachments/visuals/test/01-magna.jpg",
        widthPx: 420,
        caption: "1215 Magna Carta.",
        captionPrefix: "Figure:",
        includeCaptions: true,
        sourcePageUrl: "https://en.wikipedia.org/wiki/Magna_Carta",
        includeSourceLinks: true,
      },
      {
        concept: "Asymmetrical Federalism",
        anchorHeading: "Asymmetrical Federalism",
        anchorSnippet: "special provisions like Article 371 to accommodate regional diversity",
        vaultImagePath: "attachments/visuals/test/02-fed.jpg",
        widthPx: 420,
        caption: "Indian asymmetric federalism.",
        captionPrefix: "Figure:",
        includeCaptions: true,
        sourcePageUrl: "https://pwonlyias.com/article-371",
        includeSourceLinks: true,
      },
    ]);

    assert.equal(res.insertedCount, 2);
    // Magna Carta placed right after its paragraph, NOT above --- and NOT at end of note
    const magnaPos = res.content.indexOf("01-magna.jpg");
    const conclusionPos = res.content.indexOf("### Conclusion");
    const fedHeadingPos = res.content.indexOf("**Asymmetrical Federalism**");
    assert.ok(magnaPos > res.content.indexOf("kings are bound by law."), "Magna Carta should follow its paragraph");
    assert.ok(magnaPos < fedHeadingPos, "Magna Carta should appear before Asymmetrical Federalism");

    const fedPos = res.content.indexOf("02-fed.jpg");
    assert.ok(fedPos > fedHeadingPos && fedPos < conclusionPos, "Federalism visual should stay inside its section");
    assert.ok(res.content.includes("[Source ↗](https://pwonlyias.com/article-371)"));
  });

  it("embeds remote image URLs directly without local downloads and avoids duplicating them", () => {
    const md = "### Habeas Corpus\nProtect citizens against unlawful detention.\n";
    const op = {
      concept: "Habeas Corpus Diagram",
      anchorHeading: "Habeas Corpus",
      imageUrl: "https://example.com/images/habeas (chart) 1.png",
      widthPx: 420,
      caption: "Overview of habeas corpus.",
      captionPrefix: "Figure:",
      includeCaptions: true,
      sourcePageUrl: "https://example.com/article",
      includeSourceLinks: true,
    };

    const first = insertVisualsIntoMarkdown(md, [op]);
    assert.equal(first.insertedCount, 1);
    assert.ok(
      first.content.includes(
        "> ![Habeas Corpus Diagram|420](https://example.com/images/habeas%20%28chart%29%201.png)\n> *Figure: Overview of habeas corpus. · [Source ↗](https://example.com/article)*"
      )
    );

    const second = insertVisualsIntoMarkdown(first.content, [op]);
    assert.equal(second.insertedCount, 0);
    assert.equal(second.content, first.content);
  });

  it("never strands 4-space indented child bullets as code blocks below an inserted quote card", () => {
    const md = [
      "2. **Constitutional Asymmetry:**",
      "    - **Articles 371A to 371I:**",
      "        ",
      "        - **Article 371A (Nagaland):** protects customary law.",
      "        - **Other Article 371 Clauses:** Assam, Manipur, Sikkim.",
      "    - **Fifth Schedule:** tribal advisory councils.",
      "",
      "> [!EXAMPLE] **Real cases**",
      "> Nagaland and Mizoram.",
    ].join("\n");

    const res = insertVisualsIntoMarkdown(md, [
      {
        concept: "Constitutional Asymmetry",
        anchorSnippet: "Articles 371A to 371I",
        imageUrl: "https://example.com/chart.png",
        widthPx: 420,
        caption: "Summary chart.",
        captionPrefix: "Figure:",
        includeCaptions: true,
      },
    ]);

    assert.equal(res.insertedCount, 1);
    const embedIdx = res.content.indexOf("> ![Constitutional Asymmetry|420](https://example.com/chart.png)");
    const fifthIdx = res.content.indexOf("- **Fifth Schedule:**");
    const calloutIdx = res.content.indexOf("> [!EXAMPLE]");
    assert.ok(embedIdx > fifthIdx, "Embed should be placed after the indented list block so nested bullets stay lists");
    assert.ok(embedIdx < calloutIdx, "Embed should stay above the following callout");
  });

  it("serializes multi-candidate concepts into a visual-gallery slideshow block without duplication", () => {
    const md = "### Separation of Powers\nPowers are divided across legislature, executive, and judiciary.\n";
    const op = {
      concept: "Separation of Powers",
      anchorHeading: "Separation of Powers",
      imageUrl: "https://example.com/1.png",
      activeIndex: 1,
      widthPx: 420,
      caption: "Checks and balances diagram.",
      captionPrefix: "Figure:",
      includeCaptions: true,
      includeSourceLinks: true,
      gallerySlides: [
        { url: "https://example.com/1.png", sourcePageUrl: "https://example.com/a", source: "DuckDuckGo" },
        { url: "https://example.com/2.png", sourcePageUrl: "https://example.com/b", source: "Wikipedia" },
      ],
    };

    const res = insertVisualsIntoMarkdown(md, [op]);
    assert.equal(res.insertedCount, 1);
    assert.ok(res.content.includes("```visual-gallery"));
    assert.ok(res.content.includes('"activeIndex": 1'));
    assert.ok(res.content.includes("https://example.com/2.png"));

    const second = insertVisualsIntoMarkdown(res.content, [op]);
    assert.equal(second.insertedCount, 0);
    assert.equal(second.content, res.content);
  });

  it("cleans markdown syntax and appends suffix word for quick Google Images queries", () => {
    assert.equal(
      cleanSelectionQuery("### **Basic Structure Doctrine** (1973)", "visual"),
      "Basic Structure Doctrine (1973) visual"
    );
    assert.equal(
      cleanSelectionQuery("- [Federalism Diagram](https://a.b) visual chart", "visual"),
      "Federalism Diagram visual chart"
    );
    const longPara = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen";
    assert.equal(cleanSelectionQuery(longPara, "", 0), longPara);
  });

  it("inserts a collapsed Obsidian callout below the selected snippet", () => {
    const md = "### Federalism\nIndia is a holding-together federation.\n\n### Next\nMore text.\n";
    const res = insertVisualsIntoMarkdown(md, [
      {
        anchorSnippet: "India is a holding-together federation.",
        calloutType: "INFO",
        calloutTitle: "Google AI Mode: Federalism",
        calloutBody: "Line one explanation.\nLine two example.",
        widthPx: 420,
        includeCaptions: false,
      },
    ]);
    assert.equal(res.insertedCount, 1);
    assert.ok(
      res.content.includes(
        "India is a holding-together federation.\n\n> [!INFO]- Google AI Mode: Federalism\n> Line one explanation.\n> Line two example.\n\n### Next"
      )
    );
  });

  it("strips Google AI Mode UI chrome, highlight markers, and keeps only the latest turn", () => {
    const raw = [
      "Open sidebarNew threadSettings",
      "AI Mode reply for First Question: Old turn answer.",
      "AI Mode reply for Second Question: [Highlight start] Key point [Highlight end] explained clearly.",
      "AI can make mistakes, so double-check responses Copied to clipboard",
    ].join("\n");

    const cleaned = cleanExtractedAiModeText(raw);
    assert.equal(cleaned, "Key point explained clearly.");
  });

  it("inserts after a closing fenced code block instead of splitting an open ASCII diagram fence", () => {
    const md = [
      "### Step 2: Visual Mind-Map of Unit III",
      "",
      "```",
      "TRADITIONAL IR",
      "   |",
      "   +--> FEMINISM",
      "```",
      "",
      "### Step 3: Next Section",
    ].join("\n");

    const res = insertVisualsIntoMarkdown(md, [
      {
        concept: "Unit III Mind Map",
        anchorHeading: "Step 2: Visual Mind-Map of Unit III",
        imageUrl: "https://example.com/map.png",
        widthPx: 420,
        includeCaptions: false,
      },
    ]);

    assert.equal(res.insertedCount, 1);
    const fenceCloseIdx = res.content.indexOf("```\n\n> ![Unit III Mind Map|420]");
    assert.ok(fenceCloseIdx >= 0, "Visual embed must be inserted AFTER the closing ``` fence, never inside it");
  });

  it("toggles quick search tags & AI Mode prompts on and off cleanly", () => {
    const first = toggleQueryFragment("Basic Structure Doctrine", "diagram");
    assert.equal(first.next, "Basic Structure Doctrine diagram");
    assert.equal(first.added, true);
    assert.equal(hasQueryFragment(first.next, "diagram"), true);

    const second = toggleQueryFragment(first.next, "diagram");
    assert.equal(second.next, "Basic Structure Doctrine");
    assert.equal(second.added, false);

    const promptToggle = toggleQueryFragment("Federalism", "explain simply like I am 5");
    assert.equal(promptToggle.next, "Federalism explain simply like I am 5");
    const removed = toggleQueryFragment(promptToggle.next, "explain simply like I am 5");
    assert.equal(removed.next, "Federalism");
  });

  it("inserts collapsed callouts below the entire multi-line selection and strips echoed prompts", () => {
    const md = [
      "#### The Union Territory (UT) Model: Sub-State Asymmetry",
      "Beyond full states, India created Union Territories (Articles 239-241) for special regions.",
      "",
      "Next unrelated paragraph.",
    ].join("\n");

    const selected = [
      "#### The Union Territory (UT) Model: Sub-State Asymmetry",
      "Beyond full states, India created Union Territories (Articles 239-241) for special regions.",
    ].join("\n");

    const cleaned = cleanExtractedAiModeText(
      "The Union Territory (UT) Model: Sub-State Asymmetry Beyond full states, India created Union Territories (Articles 239-241) for special regions.\n\n## Two Tiers\nActual AI answer.",
      selected
    );
    assert.equal(cleaned, "## Two Tiers\nActual AI answer.");

    const res = insertVisualsIntoMarkdown(md, [
      {
        concept: "UT Model",
        anchorSnippet: selected,
        calloutType: "INFO",
        calloutTitle: "Google AI Mode: UT Model",
        calloutBody: cleaned,
        widthPx: 420,
        includeCaptions: false,
      },
    ]);

    const secondLineIdx = res.content.indexOf("for special regions.");
    const calloutIdx = res.content.indexOf("> [!INFO]- Google AI Mode: UT Model");
    assert.ok(calloutIdx > secondLineIdx, "Callout must appear AFTER the final line of the multi-line selection");
  });

  it("slugifies filenames and infers extensions cleanly", () => {
    assert.equal(slugifyFilename("Treaty of Westphalia (1648)!"), "treaty-of-westphalia-1648");
    assert.equal(inferExtensionFromUrlOrMime("https://upload.wikimedia.org/a/b/Pic.PNG?width=800"), "png");
    assert.equal(inferExtensionFromUrlOrMime("https://example.com/img", "image/webp"), "webp");
  });
});
