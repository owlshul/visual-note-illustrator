import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  inferExtensionFromUrlOrMime,
  insertVisualsIntoMarkdown,
  slugifyFilename,
} from "../src/inserter.ts";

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

  it("slugifies filenames and infers extensions cleanly", () => {
    assert.equal(slugifyFilename("Treaty of Westphalia (1648)!"), "treaty-of-westphalia-1648");
    assert.equal(inferExtensionFromUrlOrMime("https://upload.wikimedia.org/a/b/Pic.PNG?width=800"), "png");
    assert.equal(inferExtensionFromUrlOrMime("https://example.com/img", "image/webp"), "webp");
  });
});
