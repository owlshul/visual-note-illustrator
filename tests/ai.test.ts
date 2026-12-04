import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractJsonArray } from "../src/ai.ts";

describe("ai JSON parsing", () => {
  it("parses fenced JSON arrays cleanly", () => {
    const raw = '```json\n[{"concept":"Leviathan","searchQueries":["Hobbes Leviathan"]}]\n```';
    const parsed = extractJsonArray(raw);
    assert.equal(parsed.length, 1);
    assert.equal((parsed[0] as { concept: string }).concept, "Leviathan");
  });

  it("parses arrays embedded in explanatory text", () => {
    const raw = 'Here are suggestions:\n[{"concept":"Arendt","searchQueries":["Hannah Arendt"]}]\nHope that helps!';
    const parsed = extractJsonArray(raw);
    assert.equal(parsed.length, 1);
  });
});
