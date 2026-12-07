const express = require("express");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { selectModel } = require("./lib/ollama-models");

require("dotenv").config({ path: path.join(__dirname, ".env") });

const app = express();
const defaultPort = Number(process.env.PORT) || 3000;
const ollamaUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
const configuredModel = (process.env.OLLAMA_MODEL || "").trim();
const comfyUrl = (process.env.COMFYUI_URL || "").replace(/\/+$/, "");
const comfyCheckpoint = process.env.COMFYUI_CHECKPOINT || "";
const dataDirectory = process.env.ABEERA_DATA_DIR || path.join(__dirname, "data");
const imageDirectory = path.join(dataDirectory, "images");
const plansPath = path.join(__dirname, "config", "plans.json");
const ollamaStatusCacheDuration = 30000;
let ollamaStatusCache = null;
let ollamaStatusCachedAt = 0;
let ollamaStatusRequest = null;

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/plans", async (_req, res) => {
  try {
    const config = JSON.parse(await fs.readFile(plansPath, "utf8"));
    const validConfig =
      config &&
      /^[A-Z]{3}$/.test(config.currency) &&
      Number.isFinite(config.yearlyDiscountPercent) &&
      config.yearlyDiscountPercent >= 0 &&
      config.yearlyDiscountPercent <= 100 &&
      Array.isArray(config.plans) &&
      config.plans.length > 0 &&
      config.plans.every((plan) =>
        plan &&
        typeof plan.id === "string" &&
        typeof plan.name === "string" &&
        Number.isFinite(plan.monthlyPrice) &&
        plan.monthlyPrice >= 0 &&
        Number.isFinite(plan.yearlyPrice) &&
        plan.yearlyPrice >= 0 &&
        Array.isArray(plan.features) &&
        plan.features.every((feature) => typeof feature === "string") &&
        plan.limits &&
        Number.isFinite(plan.limits.messagesPerDay) &&
        plan.limits.messagesPerDay >= 0 &&
        Number.isFinite(plan.limits.imagesPerMonth) &&
        plan.limits.imagesPerMonth >= 0 &&
        Number.isFinite(plan.limits.maxUploadMB) &&
        plan.limits.maxUploadMB >= 0
      );
    if (!validConfig) throw new Error("Plan config has missing or invalid values.");
    res.json({ ...config, paymentsConfigured: false });
  } catch (error) {
    console.error("Could not load config/plans.json:", error.message);
    res.status(500).json({ error: "Plan information is unavailable. Check config/plans.json." });
  }
});

async function fetchWithTimeout(url, options = {}, timeout = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOllamaStatus() {
  try {
    const response = await fetchWithTimeout(`${ollamaUrl}/api/tags`, {}, 4000);
    if (!response.ok) {
      return {
        ok: false,
        model: null,
        modelAvailable: false,
        installedModels: [],
        installedGemmaModels: [],
        error: `Ollama responded with HTTP ${response.status} while checking its installed models.`
      };
    }

    const data = await response.json();
    const installedModels = (data.models || [])
      .map((item) => item && item.name)
      .filter((name) => typeof name === "string" && name.length > 0);
    const installedGemmaModels = installedModels.filter((name) => name.toLowerCase().includes("gemma"));
    const selection = selectModel(installedModels, configuredModel);
    const modelAvailable = Boolean(selection.model);
    const configuredWasFound = selection.source === "configured";
    const error = modelAvailable
      ? null
      : configuredModel
        ? `The configured model "${configuredModel}" is not installed in Ollama, and no Gemma model was found. Double-click Download Gemma Model.bat in your Abeera AI folder, then select Check now.`
        : "Ollama is reachable, but no Gemma model is installed. Double-click Download Gemma Model.bat in your Abeera AI folder, then select Check now.";

    return {
      ok: true,
      model: selection.model,
      modelSource: selection.source,
      modelAvailable,
      installedModels,
      installedGemmaModels,
      notice: configuredModel && !configuredWasFound && modelAvailable
        ? `Configured model "${configuredModel}" was not found. Automatically using installed model "${selection.model}".`
        : null,
      error
    };
  } catch (error) {
    return {
      ok: false,
      model: null,
      modelSource: null,
      modelAvailable: false,
      installedModels: [],
      installedGemmaModels: [],
      error: error.name === "AbortError"
        ? "Ollama did not respond in time. Make sure the Ollama app is running, then try again."
        : "Could not connect to Ollama. Start the Ollama app and check that its local API is available."
    };
  }
}

async function getOllamaStatus({ forceRefresh = false } = {}) {
  if (!forceRefresh && ollamaStatusCache && Date.now() - ollamaStatusCachedAt < ollamaStatusCacheDuration) {
    return ollamaStatusCache;
  }
  if (ollamaStatusRequest) return ollamaStatusRequest;

  ollamaStatusRequest = fetchOllamaStatus();
  try {
    const status = await ollamaStatusRequest;
    if (status.ok) {
      ollamaStatusCache = status;
      ollamaStatusCachedAt = Date.now();
    }
    return status;
  } finally {
    ollamaStatusRequest = null;
  }
}

app.get("/api/health", async (req, res) => {
  const status = await getOllamaStatus({ forceRefresh: req.query.refresh === "1" });
  res.json({ ...status, imageGenerationAvailable: Boolean(comfyUrl && comfyCheckpoint) });
});

async function writeNdjson(res, value) {
  if (res.destroyed || res.writableEnded) return false;
  if (res.write(`${JSON.stringify(value)}\n`)) return true;

  return new Promise((resolve) => {
    const finish = () => {
      res.removeListener("drain", finish);
      res.removeListener("close", finish);
      resolve(!res.destroyed);
    };
    res.once("drain", finish);
    res.once("close", finish);
  });
}

app.post("/api/chat", async (req, res) => {
  const messages = req.body && req.body.messages;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 40) {
    return res.status(400).json({ error: "Send between 1 and 40 conversation messages." });
  }
  const validMessages = messages.every((message) =>
    message &&
    ["user", "assistant"].includes(message.role) &&
    typeof message.content === "string" &&
    message.content.trim().length > 0 &&
    message.content.length <= 12000
  );
  if (!validMessages) return res.status(400).json({ error: "A message is invalid or too long." });

  let status = await getOllamaStatus();
  if (!status.ok || !status.modelAvailable) {
    return res.status(503).json({ error: status.error });
  }

  const buildChatRequest = (selectedModel, signal) => fetch(`${ollamaUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model: selectedModel,
        stream: true,
        keep_alive: "10m",
        options: {
          temperature: 0.3,
          top_p: 0.9,
          repeat_penalty: 1.1,
          num_predict: 400
        },
        messages: [
          {
            role: "system",
            content: "You are Abeera, a friendly AI assistant. Talk warmly and naturally, like a helpful friend, but do not claim to be human. Match the user's language and tone. If the user writes in Urdu or Roman Urdu, reply in Roman Urdu. For English, use simple everyday words; avoid difficult vocabulary and formal, corporate, or academic language. Answer directly and stay relevant. Keep replies useful and under 100 words unless the user asks for details. Avoid long essays and repetition; explain things simply, using examples only when helpful. Use emojis occasionally, not in every reply. Do not use these as filler or transitions unless the user asks about them: Furthermore, Moreover, However, Consequently, In conclusion, I would be delighted. Use earlier messages to understand follow-ups. If the request is unclear, ask one brief question; be honest rather than guessing. Answer every part of the request. Respond with care when the user is upset."
          },
          ...messages.map(({ role, content }) => ({ role, content: content.trim() }))
        ]
      })
    });

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 120000);
  const abortOnDisconnect = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on("close", abortOnDisconnect);
  try {
    let response = await buildChatRequest(status.model, controller.signal);
    if (response.status === 404) {
      await response.body?.cancel();
      const refreshedStatus = await getOllamaStatus({ forceRefresh: true });
      if (refreshedStatus.modelAvailable && refreshedStatus.model !== status.model) {
        status = refreshedStatus;
        response = await buildChatRequest(status.model, controller.signal);
      } else {
        return res.status(503).json({
          error: refreshedStatus.error || `Ollama no longer has the detected model "${status.model}". Refresh the model status and try again.`
        });
      }
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const detail = data.error || `Ollama returned HTTP ${response.status}`;
      if (response.status === 404) {
        return res.status(503).json({
          error: `Ollama could not load "${status.model}". Check the installed model in Settings or install a Gemma model with Download Gemma Model.bat.`
        });
      }
      return res.status(502).json({ error: detail });
    }

    if (!response.body) {
      return res.status(502).json({ error: "Ollama did not provide a streaming response." });
    }

    res.status(200).set({
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Content-Type-Options": "nosniff"
    });
    res.flushHeaders();

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let hasContent = false;
    const handleChunk = async (line) => {
      if (!line.trim()) return;
      let chunk;
      try {
        chunk = JSON.parse(line);
      } catch {
        throw new Error("Ollama returned an invalid streaming response.");
      }
      if (chunk.error) throw new Error(chunk.error);
      const content = chunk.message && chunk.message.content;
      if (typeof content === "string" && content) {
        hasContent = true;
        if (!await writeNdjson(res, { type: "token", content })) {
          throw new Error("The client disconnected.");
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        await handleChunk(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) await handleChunk(buffer);
    if (!hasContent) throw new Error("The model returned an empty response. Check the Ollama model and try again.");
    await writeNdjson(res, { type: "done", model: status.model, modelSource: status.modelSource });
    res.end();
  } catch (error) {
    const message = error.name === "AbortError"
      ? timedOut
        ? `The ${status.model} model took too long to respond. Try again or install a smaller Gemma model.`
        : "Could not reach Ollama while generating a reply. Make sure the Ollama app is running, then try again."
      : error.message;
    if (res.headersSent) {
      if (!res.destroyed) {
        await writeNdjson(res, { type: "error", error: message });
        res.end();
      }
    } else {
      res.status(503).json({ error: message });
    }
  } finally {
    clearTimeout(timeout);
    res.removeListener("close", abortOnDisconnect);
  }
});

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

app.post("/api/images", async (req, res) => {
  const prompt = req.body && req.body.prompt;
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 1000) {
    return res.status(400).json({ error: "Enter an image prompt of up to 1,000 characters." });
  }
  if (!comfyUrl || !comfyCheckpoint) {
    return res.status(503).json({
      error: "Image generation is not configured. Add COMFYUI_URL and COMFYUI_CHECKPOINT to .env, then restart Abeera AI."
    });
  }

  const workflow = {
    "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: comfyCheckpoint } },
    "2": { class_type: "CLIPTextEncode", inputs: { text: prompt.trim(), clip: ["1", 1] } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: "low quality, blurry, distorted", clip: ["1", 1] } },
    "4": { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
    "5": {
      class_type: "KSampler",
      inputs: {
        seed: crypto.randomInt(0, 2147483647),
        steps: 24,
        cfg: 7,
        sampler_name: "euler",
        scheduler: "normal",
        denoise: 1,
        model: ["1", 0],
        positive: ["2", 0],
        negative: ["3", 0],
        latent_image: ["4", 0]
      }
    },
    "6": { class_type: "VAEDecode", inputs: { samples: ["5", 0], vae: ["1", 2] } },
    "7": { class_type: "SaveImage", inputs: { filename_prefix: "abeera-ai", images: ["6", 0] } }
  };

  try {
    const queued = await fetchWithTimeout(`${comfyUrl}/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: workflow })
    }, 15000);
    const queuedData = await queued.json().catch(() => ({}));
    if (!queued.ok || !queuedData.prompt_id) {
      throw new Error(queuedData.error || "ComfyUI did not accept the generation request. Check the checkpoint name.");
    }

    let output;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await wait(1000);
      const historyResponse = await fetchWithTimeout(`${comfyUrl}/history/${encodeURIComponent(queuedData.prompt_id)}`, {}, 10000);
      if (!historyResponse.ok) continue;
      const history = await historyResponse.json();
      const outputs = history[queuedData.prompt_id] && history[queuedData.prompt_id].outputs;
      const images = outputs && outputs["7"] && outputs["7"].images;
      if (images && images.length) {
        output = images[0];
        break;
      }
    }
    if (!output) throw new Error("Image generation timed out. Check the ComfyUI server and GPU status.");

    const imageUrl = new URL("/view", comfyUrl);
    imageUrl.searchParams.set("filename", output.filename);
    imageUrl.searchParams.set("subfolder", output.subfolder || "");
    imageUrl.searchParams.set("type", output.type || "output");
    const imageResponse = await fetchWithTimeout(imageUrl, {}, 20000);
    if (!imageResponse.ok) throw new Error("ComfyUI created an image but it could not be downloaded.");
    const contentType = imageResponse.headers.get("content-type") || "image/png";
    const extension = contentType.includes("jpeg") ? "jpg" : "png";
    await fs.mkdir(imageDirectory, { recursive: true });
    const id = `${Date.now()}-${crypto.randomUUID()}`;
    await fs.writeFile(path.join(imageDirectory, `${id}.${extension}`), Buffer.from(await imageResponse.arrayBuffer()));
    res.json({ id, url: `/api/images/${id}`, prompt: prompt.trim(), createdAt: new Date().toISOString() });
  } catch (error) {
    res.status(502).json({ error: `Image generation failed: ${error.message}` });
  }
});

app.get("/api/images", async (_req, res) => {
  try {
    const entries = await fs.readdir(imageDirectory, { withFileTypes: true });
    const images = await Promise.all(entries
      .filter((entry) => entry.isFile() && /\.(png|jpg)$/.test(entry.name))
      .map(async (entry) => {
        const stat = await fs.stat(path.join(imageDirectory, entry.name));
        return {
          id: entry.name.replace(/\.(png|jpg)$/, ""),
          url: `/api/images/${entry.name.replace(/\.(png|jpg)$/, "")}`,
          createdAt: stat.mtime.toISOString()
        };
      }));
    res.json(images.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  } catch (error) {
    if (error.code === "ENOENT") return res.json([]);
    res.status(500).json({ error: "Could not read the image library." });
  }
});

app.get("/api/images/:id", async (req, res) => {
  if (!/^\d+-[a-f0-9-]+$/.test(req.params.id)) return res.status(400).end();
  const candidates = ["png", "jpg"];
  for (const extension of candidates) {
    const imagePath = path.join(imageDirectory, `${req.params.id}.${extension}`);
    try {
      await fs.access(imagePath);
      return res.sendFile(imagePath);
    } catch (error) {
      if (error.code !== "ENOENT") return res.status(500).end();
    }
  }
  res.status(404).json({ error: "Image not found." });
});

app.delete("/api/images/:id", async (req, res) => {
  if (!/^\d+-[a-f0-9-]+$/.test(req.params.id)) return res.status(400).end();
  let deleted = false;
  for (const extension of ["png", "jpg"]) {
    try {
      await fs.unlink(path.join(imageDirectory, `${req.params.id}.${extension}`));
      deleted = true;
    } catch (error) {
      if (error.code !== "ENOENT") return res.status(500).json({ error: "Could not delete the image." });
    }
  }
  return deleted ? res.json({ ok: true }) : res.status(404).json({ error: "Image not found." });
});

function startServer(options = {}) {
  const port = options.port === undefined ? defaultPort : options.port;
  const host = options.host || "127.0.0.1";
  const server = app.listen(port, host, () => {
    const address = server.address();
    const listeningPort = address && typeof address === "object" ? address.port : port;
    console.log(`Abeera AI is ready at http://${host}:${listeningPort}`);
    console.log(`Ollama model: ${configuredModel || "auto-detect installed Gemma"} (${ollamaUrl})`);
  });
  return server;
}

if (require.main === module) startServer();

module.exports = { startServer };
