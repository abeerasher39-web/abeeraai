const assert = require("node:assert/strict");
const test = require("node:test");
const { selectModel } = require("../lib/ollama-models");

test("uses a configured model when its installed Ollama tag matches", () => {
  assert.deepEqual(
    selectModel(["gemma3:1b", "gemma3:latest"], "gemma3:latest"),
    { model: "gemma3:latest", source: "configured" }
  );
});

test("falls back to an installed Gemma tag when configured model is stale", () => {
  assert.deepEqual(
    selectModel(["gemma3:1b", "gemma3:latest"], "gemma3:4b"),
    { model: "gemma3:1b", source: "auto-detected" }
  );
});

test("matches the actual installed tag when the configured name is a family prefix", () => {
  assert.deepEqual(
    selectModel(["gemma3:1b", "gemma3:latest"], "gemma3"),
    { model: "gemma3:1b", source: "configured" }
  );
});

test("does not select a non-Gemma model when no model is configured", () => {
  assert.deepEqual(
    selectModel(["llama3:latest", "mistral:7b"]),
    { model: null, source: null }
  );
});
