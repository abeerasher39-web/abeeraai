const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");

test("streams Ollama responses and reuses recent model discovery", async () => {
  const originalFetch = global.fetch;
  const originalBaseUrl = process.env.OLLAMA_BASE_URL;
  const originalModel = process.env.OLLAMA_MODEL;
  const ollamaUrl = "http://ollama.test";
  const chatRequests = [];
  let tagRequests = 0;

  process.env.OLLAMA_BASE_URL = ollamaUrl;
  process.env.OLLAMA_MODEL = "gemma3:4b";

  global.fetch = async (input, options) => {
    const url = String(input);
    if (url === `${ollamaUrl}/api/tags`) {
      tagRequests += 1;
      return new Response(JSON.stringify({ models: [{ name: "gemma3:4b" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    if (url === `${ollamaUrl}/api/chat`) {
      chatRequests.push(JSON.parse(options.body));
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('{"message":{"content":"Here is "},"done":false}\n'));
          setTimeout(() => {
            controller.enqueue(encoder.encode('{"message":{"content":"the explanation."},"done":false}\n{"done":true}\n'));
            controller.close();
          }, 5);
        }
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" }
      });
    }
    return originalFetch(input, options);
  };

  const { startServer } = require("../server");
  const server = startServer({ port: 0 });

  try {
    await once(server, "listening");
    const address = server.address();
    const request = (messages) => originalFetch(`http://127.0.0.1:${address.port}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages })
    });
    const messages = [
      { role: "user", content: "Explain gravity simply." },
      { role: "assistant", content: "Gravity pulls objects together." },
      { role: "user", content: "Roman Urdu mein bhi samjhao." }
    ];

    const response = await request(messages);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/x-ndjson/);
    const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(events, [
      { type: "token", content: "Here is " },
      { type: "token", content: "the explanation." },
      { type: "done", model: "gemma3:4b", modelSource: "configured" }
    ]);

    const secondResponse = await request(messages);
    assert.equal(secondResponse.status, 200);
    await secondResponse.text();
    assert.equal(tagRequests, 1);
    assert.equal(chatRequests.length, 2);
    assert.equal(chatRequests[0].model, "gemma3:4b");
    assert.equal(chatRequests[0].stream, true);
    assert.equal(chatRequests[0].keep_alive, "10m");
    assert.deepEqual(chatRequests[0].options, {
      temperature: 0.3,
      top_p: 0.9,
      repeat_penalty: 1.1,
      num_predict: 400
    });
    assert.deepEqual(chatRequests[0].messages.slice(1), messages);
    assert.match(chatRequests[0].messages[0].content, /helpful friend/i);
    assert.match(chatRequests[0].messages[0].content, /under 100 words/i);
    assert.match(chatRequests[0].messages[0].content, /Roman Urdu/i);
  } finally {
    server.close();
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    global.fetch = originalFetch;
    if (originalBaseUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = originalBaseUrl;
    if (originalModel === undefined) delete process.env.OLLAMA_MODEL;
    else process.env.OLLAMA_MODEL = originalModel;
  }
});
