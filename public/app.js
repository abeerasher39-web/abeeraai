(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const STORE = {
    chats: "abeera.chats.v1",
    projects: "abeera.projects.v1",
    tasks: "abeera.tasks.v1",
    plugins: "abeera.plugins.v1",
    theme: "abeera.theme.v1"
  };
  const pluginCatalog = [
    { id: "web-search", name: "Web search", icon: "⌕", description: "Search the web for current information and useful sources.", category: "Research" },
    { id: "calendar", name: "Calendar", icon: "▦", description: "Plan your day and keep track of important dates.", category: "Productivity" },
    { id: "code-runner", name: "Code assistant", icon: "</>", description: "Explore code, explain snippets, and get development help.", category: "Development" },
    { id: "writing", name: "Writing studio", icon: "✎", description: "Draft, refine, and brainstorm your next great idea.", category: "Creativity" },
    { id: "translator", name: "Translator", icon: "文", description: "Translate naturally between English, Urdu, and more.", category: "Language" },
    { id: "study-coach", name: "Study coach", icon: "▤", description: "Break down a topic and build a personalized study plan.", category: "Learning" }
  ];
  const tools = [
    { icon: "✳", title: "Ask anything", detail: "Get clear explanations, brainstorm ideas, and think through tricky questions with your local Gemma model." },
    { icon: "▧", title: "Create images", detail: "Turn a written prompt into an image with your own local ComfyUI installation." },
    { icon: "▤", title: "Work with files", detail: "Keep PDFs, notes, and images organized in your private local library." },
    { icon: "◷", title: "Plan ahead", detail: "Add reminders and scheduled tasks. Get a browser notification at the time you choose." },
    { icon: "▱", title: "Organize projects", detail: "Group related conversations into focused workspaces." },
    { icon: "◐", title: "Your way", detail: "Switch between light and dark themes. Your chats and settings stay in this browser." }
  ];
  let state = {
    page: "chat",
    activeChatId: null,
    projectFilter: null,
    searchQuery: "",
    images: [],
    health: null,
    sending: false,
    attachedFiles: [],
    planConfig: null,
    plansLoading: false,
    plansError: null,
    billingCycle: "monthly"
  };

  function read(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value == null ? fallback : value;
    } catch { return fallback; }
  }
  function write(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
  function chats() { return read(STORE.chats, []); }
  function projects() { return read(STORE.projects, []); }
  function tasks() { return read(STORE.tasks, []); }
  function activePlugins() { return read(STORE.plugins, []); }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  }
  function formatDate(date) {
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(date));
  }
  let toastTimer;
  function toast(message, error = false) {
    const el = $("#toast");
    el.textContent = message;
    el.className = `toast show${error ? " error" : ""}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = "toast"; }, 2800);
  }
  async function api(url, options = {}) {
    let response;
    try {
      response = await fetch(url, {
        ...options,
        headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
      });
    } catch {
      throw new Error("Could not reach the Abeera AI server. Make sure it is running and refresh the page.");
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  }
  async function streamChat(messages, onToken) {
    let response;
    try {
      response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages })
      });
    } catch {
      throw new Error("Could not reach the Abeera AI server. Make sure it is running and refresh the page.");
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${response.status}).`);
    }
    if (!response.body) throw new Error("Your browser does not support streamed AI responses.");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let message = "";
    let metadata = {};
    let receivedDone = false;
    const handleLine = (line) => {
      if (!line.trim()) return;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        throw new Error("Abeera received an invalid streaming response.");
      }
      if (event.type === "error") throw new Error(event.error || "Abeera could not finish the response.");
      if (event.type === "token" && typeof event.content === "string") {
        message += event.content;
        onToken(event.content);
      } else if (event.type === "done") {
        metadata = event;
        receivedDone = true;
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        handleLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleLine(buffer);
    if (!receivedDone || !message.trim()) throw new Error("The response stream ended before Abeera finished replying.");
    return { message, model: metadata.model, modelSource: metadata.modelSource };
  }
  function titleFor(page) {
    return {
      chat: state.activeChatId ? (chats().find((chat) => chat.id === state.activeChatId)?.title || "Chat") : (state.projectFilter ? (projects().find((project) => project.id === state.projectFilter)?.name || "Project") : "New chat"),
      search: "Search chats", images: "Images", tasks: "Scheduled tasks", library: "Library",
      plugins: "Plugins", explore: "Explore", projects: "Projects", settings: "Settings", upgrade: "Upgrade plans"
    }[page] || "Workspace";
  }
  function setPage(page) {
    state.page = page;
    state.projectFilter = page === "chat" ? state.projectFilter : null;
    $("#top-section").textContent = page === "chat" ? "Workspace" : "Workspace";
    $("#top-title").textContent = titleFor(page);
    $$(".nav-item[data-page], .upgrade-sidebar-button").forEach((item) => item.classList.toggle("active", item.dataset.page === page));
    $("#sidebar").classList.remove("mobile-open");
    render();
    if (page === "images") refreshImagesAndRender();
    if (page === "upgrade" && !state.planConfig && !state.plansLoading) loadPlans();
  }
  function saveChats(items) {
    write(STORE.chats, items);
    renderChatList();
  }
  function makeChat() {
    const chat = { id: crypto.randomUUID(), title: "New chat", messages: [], createdAt: new Date().toISOString(), projectId: state.projectFilter || null };
    const list = chats();
    list.unshift(chat);
    saveChats(list);
    state.activeChatId = chat.id;
    state.page = "chat";
    $("#top-title").textContent = "New chat";
    render();
  }
  function renderChatList() {
    const list = chats().slice(0, 30);
    $("#chat-list").innerHTML = list.length ? list.map((chat) => `
      <div class="chat-history-item ${chat.id === state.activeChatId ? "selected" : ""}" data-open-chat="${chat.id}">
        <span class="chat-history-title">${escapeHtml(chat.title)}</span>
        <span class="chat-row-actions">
          <button data-rename-chat="${chat.id}" aria-label="Rename chat">✎</button>
          <button data-delete-chat="${chat.id}" aria-label="Delete chat">×</button>
        </span>
      </div>`).join("") : `<div class="chat-history-item" style="color:var(--muted);cursor:default">Your chats will appear here</div>`;
  }
  function chatModelWarningMarkup() {
    if (!state.health || state.health.modelAvailable) return `<div id="chat-model-warning" hidden></div>`;
    const heading = state.health.ok ? "Gemma model needs attention" : "Ollama is unavailable";
    return `<div id="chat-model-warning" class="banner warning chat-model-warning" role="status"><span>!</span><div><strong>${heading}</strong>${escapeHtml(state.health.error || "Check the Ollama connection in Settings.")} <button type="button" class="text-button" data-action="show-model-guide">Setup guide</button></div></div>`;
  }
  function chatWelcome() {
    return `${chatModelWarningMarkup()}<section class="welcome">
      <div class="welcome-orb">✳</div>
      <h1>Good ideas start<br>with <span>a conversation.</span></h1>
      <p>Your thoughtful AI companion, powered by your local Gemma model.<br>Ask in English, Urdu, or Roman Urdu.</p>
      <div class="suggestion-grid">
        <button class="suggestion-card" data-suggestion="Explain a complex idea in simple words"><span class="suggestion-icon">✧</span><span><strong>Make it make sense</strong><small>Explain a complex idea in simple words</small></span></button>
        <button class="suggestion-card" data-suggestion="Help me brainstorm a creative project"><span class="suggestion-icon">◉</span><span><strong>Find a fresh perspective</strong><small>Brainstorm ideas for a creative project</small></span></button>
        <button class="suggestion-card" data-suggestion="Help me understand this code step by step"><span class="suggestion-icon">&lt;/&gt;</span><span><strong>Build something brilliant</strong><small>Walk through code, one step at a time</small></span></button>
        <button class="suggestion-card" data-suggestion="Help me plan my week with realistic priorities"><span class="suggestion-icon">⌁</span><span><strong>Bring order to the week</strong><small>Make a plan that feels doable</small></span></button>
      </div>
    </section>`;
  }
  function messageHtml(message, index) {
    const isUser = message.role === "user";
    return `<article class="message ${isUser ? "user" : "assistant"}">
      ${isUser ? "" : `<span class="message-avatar">✳</span>`}
      <div class="message-body">
        <div class="message-label">${isUser ? "You" : "Abeera"}</div>
        <div class="message-content">${escapeHtml(message.content)}</div>
        ${isUser ? "" : `<div class="message-actions">
          <button data-copy-message="${index}">▢ Copy</button>
          <button data-regenerate="${index}" ${state.sending ? "disabled" : ""}>↻ Regenerate</button>
        </div>`}
      </div>
    </article>`;
  }
  function chatPage() {
    const chat = chats().find((item) => item.id === state.activeChatId);
    const messages = chat ? chat.messages : [];
    return `<section class="chat-workspace">
      <div class="chat-scroll" id="chat-scroll">
        ${messages.length ? `<div class="messages">${messages.map(messageHtml).join("")}</div>` : chatWelcome()}
      </div>
      <div class="composer-wrap">
        <form class="composer" id="chat-form">
          <div id="attachment-list">${state.attachedFiles.map((file, index) => `<span class="attached-file">${escapeHtml(file.name)} <button type="button" data-remove-attachment="${index}" aria-label="Remove attachment">×</button></span>`).join("")}</div>
          <textarea id="chat-input" rows="1" placeholder="Message Abeera..." aria-label="Message Abeera"></textarea>
          <div class="composer-toolbar">
            <div class="composer-tools">
              <button type="button" class="tool-button" id="attach-button" aria-label="Attach a file" title="Attach a file">＋</button>
              <input id="chat-file-input" type="file" accept=".pdf,.txt,image/*" multiple hidden>
              <button type="button" class="tool-button" data-page="images" aria-label="Create an image" title="Create an image">▧</button>
              <span class="composer-hint">${state.projectFilter ? `In ${escapeHtml(projects().find((project) => project.id === state.projectFilter)?.name || "project")} · ` : ""}Enter to send · Shift + Enter for a new line</span>
            </div>
            <button type="submit" class="send-button" id="send-button" aria-label="Send message" ${state.sending ? "disabled" : ""}>↑</button>
          </div>
        </form>
        <div class="composer-caption">Abeera can make mistakes. Your conversations stay on this device.</div>
      </div>
    </section>`;
  }
  function pageHeading(eyebrow, title, description, button = "") {
    return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${description}</p></div>${button}</div>`;
  }
  function emptyState(icon, heading, body, action = "") {
    return `<div class="empty-state"><span>${icon}</span><h3>${heading}</h3><p>${body}</p>${action}</div>`;
  }
  function searchPage() {
    const list = chats().filter((chat) => !state.searchQuery || `${chat.title} ${chat.messages.map((m) => m.content).join(" ")}`.toLowerCase().includes(state.searchQuery.toLowerCase()));
    return `<div class="page-container">${pageHeading("Your workspace","Search chats","Find a conversation by title or anything you remember saying.")}
      <label class="search-field"><span>⌕</span><input id="search-input" type="search" placeholder="Search conversations..." value="${escapeHtml(state.searchQuery)}" autofocus></label>
      <div class="search-results">${state.searchQuery ? `${list.length} result${list.length === 1 ? "" : "s"}` : "Your recent conversations"}</div>
      <div class="result-list">${list.length ? list.map((chat) => `<button class="result-item" data-open-chat="${chat.id}"><span class="result-item-icon">◈</span><span class="result-copy"><strong>${escapeHtml(chat.title)}</strong><small>${chat.messages.length} messages · ${formatDate(chat.createdAt)}</small></span><span>›</span></button>`).join("") : emptyState("⌕", state.searchQuery ? "No conversations found" : "No conversations yet", state.searchQuery ? "Try another search term." : "Start chatting and your conversations will be easy to find here.", `<button class="primary-button" data-action="new-chat">Start a chat</button>`)}</div></div>`;
  }
  async function loadImages() {
    try { state.images = await api("/api/images"); }
    catch (error) { toast(error.message, true); state.images = []; }
  }
  function imagesPage() {
    return `<div class="page-container">${pageHeading("Create & collect","Images","Create original images with your local ComfyUI setup, then find them here.","<button class='primary-button' data-action='image-prompt'>＋ Create image</button>")}
      <div class="banner ${state.health && !state.health.imageGenerationAvailable ? "warning" : ""}"><span>✦</span><div><strong>${state.health && state.health.imageGenerationAvailable ? "Local image generation is ready" : "Connect a local image model"}</strong>${state.health && state.health.imageGenerationAvailable ? "Your ComfyUI server is configured. Describe your image to get started." : "Abeera uses ComfyUI for image generation. Add COMFYUI_URL and COMFYUI_CHECKPOINT to .env to enable it. No generated images are faked."}</div></div>
      <div class="section-label">Your image history</div>
      ${state.images.length ? `<div class="image-grid">${state.images.map((image) => `<div class="image-card"><img src="${image.url}" alt="AI-generated image"><div class="item-actions"><span>${formatDate(image.createdAt)}</span><button data-download-image="${image.id}">↓ Save</button><button data-delete-image="${image.id}" aria-label="Delete image">×</button></div></div>`).join("")}</div>` : emptyState("▧","Your canvas is waiting","Images you create with your connected local model will be saved here.","<button class='secondary-button' data-action='image-prompt'>Write an image prompt</button>")}</div>`;
  }
  function tasksPage() {
    const list = tasks().sort((a,b) => new Date(a.when)-new Date(b.when));
    return `<div class="page-container">${pageHeading("Stay on track","Scheduled tasks","A gentle nudge at the right moment. Reminders use browser notifications.","<button class='primary-button' data-action='new-task'>＋ New reminder</button>")}
      <div class="banner"><span>◷</span><div><strong>Reminders run in this browser</strong>Keep Abeera AI open and allow notifications to receive a reminder at its scheduled time.</div></div>
      <div class="section-label">Upcoming</div>${list.length ? list.map((task) => `<div class="task-item"><span class="task-icon">◷</span><span class="item-copy"><strong>${escapeHtml(task.title)}</strong><small>${formatDate(task.when)}${task.note ? ` · ${escapeHtml(task.note)}` : ""}</small></span><span class="item-actions"><button data-edit-task="${task.id}">Edit</button><button data-delete-task="${task.id}" aria-label="Delete task">Delete</button></span></div>`).join("") : emptyState("◷","Nothing on the calendar","Create a reminder to keep a little promise to your future self.","<button class='primary-button' data-action='new-task'>Create a reminder</button>")}</div>`;
  }
  function projectsPage() {
    const list = projects();
    const openProject = list.find((project) => project.id === state.openProjectId);
    if (openProject) {
      const relatedChats = chats().filter((chat) => chat.projectId === openProject.id);
      return `<div class="page-container">${pageHeading("Project workspace",escapeHtml(openProject.name),escapeHtml(openProject.description || "A focused space for your ideas and conversations."),`<button class='primary-button' data-action='start-project-chat'>＋ New conversation</button>`)}
        <button class="text-button" data-action="back-projects">← All projects</button><div class="section-label">Conversations · ${relatedChats.length}</div>
        ${relatedChats.length ? relatedChats.map((chat) => `<button class="result-item" style="width:100%;margin-bottom:8px;text-align:left" data-open-chat="${chat.id}"><span class="result-item-icon">◈</span><span class="result-copy"><strong>${escapeHtml(chat.title)}</strong><small>${chat.messages.length} messages · ${formatDate(chat.createdAt)}</small></span><span>›</span></button>`).join("") : emptyState("◈","Your project starts here","Start a conversation and it will be saved to this project.","<button class='primary-button' data-action='start-project-chat'>Start a conversation</button>")}</div>`;
    }
    return `<div class="page-container">${pageHeading("Your focus spaces","Projects","Keep related chats together and make room for your best work.","<button class='primary-button' data-action='new-project'>＋ New project</button>")}
      ${list.length ? `<div class="card-grid">${list.map((project) => {
        const count = chats().filter((chat) => chat.projectId === project.id).length;
        return `<article class="surface-card"><div class="card-icon">▱</div><h3>${escapeHtml(project.name)}</h3><p>${escapeHtml(project.description || "A focused space for your ideas and conversations.")}</p><div class="card-footer"><span class="pill">${count} conversation${count === 1 ? "" : "s"}</span><span class="item-actions"><button data-open-project="${project.id}">Open →</button><button data-edit-project="${project.id}">Edit</button><button data-delete-project="${project.id}">×</button></span></div></article>`;
      }).join("")}</div>` : emptyState("▱","A space for every big idea","Create a project to group conversations around something you care about.","<button class='primary-button' data-action='new-project'>Create a project</button>")}</div>`;
  }
  function libraryPage() {
    return `<div class="page-container">${pageHeading("Your personal collection","Library","Keep important files and references close. Your files stay in this browser.","<button class='primary-button' data-action='upload-file'>↑ Add files</button>")}
      <div class="banner"><span>⌑</span><div><strong>Stored privately on this device</strong>PDF, text, and image files are saved in your browser's local database, not uploaded to a server.</div></div>
      <input id="library-file-input" type="file" accept=".pdf,.txt,image/*" multiple hidden><div id="library-content"><div class="loading"><span class="spinner"></span>Loading your library…</div></div></div>`;
  }
  function pluginPage() {
    const active = activePlugins();
    return `<div class="page-container">${pageHeading("Make Abeera yours","Plugins","Explore optional integrations. Connections are saved locally in this browser.")}
      <div class="banner warning"><span>ⓘ</span><div><strong>About plugin connections</strong>These switches manage your plugin preferences only. External services are not contacted until a connector is configured.</div></div>
      <div class="card-grid">${pluginCatalog.map((plugin) => {
        const connected = active.includes(plugin.id);
        return `<article class="surface-card"><div class="card-top"><div class="card-icon">${plugin.icon}</div><span class="pill ${connected ? "connected" : ""}">${connected ? "● Active" : plugin.category}</span></div><h3>${plugin.name}</h3><p>${plugin.description}</p><div class="card-footer"><span class="pill">${plugin.category}</span><button class="${connected ? "secondary-button" : "primary-button"}" data-toggle-plugin="${plugin.id}">${connected ? "Disconnect" : "Connect"}</button></div></article>`;
      }).join("")}</div></div>`;
  }
  function explorePage() {
    return `<div class="page-container">${pageHeading("A little inspiration","Explore Abeera","A thoughtful set of tools for the way you think, learn, and create.")}
      <div class="banner"><span>✦</span><div><strong>Your AI, on your terms</strong>Conversations use your local Ollama model. Files and preferences remain on this device.</div></div>
      <div class="surface-card">${tools.map((tool) => `<div class="tool-feature"><span class="card-icon">${tool.icon}</span><span><h3>${tool.title}</h3><p>${tool.detail}</p></span></div>`).join("")}</div>
      <div class="section-label">Get started</div><div class="card-grid">
        <button class="surface-card result-item" data-action="new-chat"><span class="card-icon">◈</span><span class="result-copy"><strong>Start a conversation</strong><small>Ask about anything that's on your mind.</small></span><span>→</span></button>
        <button class="surface-card result-item" data-page="projects"><span class="card-icon">▱</span><span class="result-copy"><strong>Create a project</strong><small>Give your next idea its own space.</small></span><span>→</span></button>
        <button class="surface-card result-item" data-page="settings"><span class="card-icon">⚙</span><span class="result-copy"><strong>Personalize your space</strong><small>Choose the theme that feels right.</small></span><span>→</span></button>
      </div></div>`;
  }
  function settingsPage() {
    const dark = document.body.classList.contains("dark");
    const status = state.health;
    const installedGemmaModels = status?.installedGemmaModels || [];
    const modelSource = status?.modelSource === "auto-detected"
      ? "Detected automatically from installed Gemma models."
      : status?.modelSource === "configured"
        ? "Matched the OLLAMA_MODEL setting to an installed model."
        : "A Gemma model has not been selected.";
    return `<div class="page-container">${pageHeading("Make yourself at home","Settings","Your preferences are saved in this browser.")}
      <div class="section-label">Appearance</div><div class="surface-card">
        <div class="setting-row"><span><strong>Dark appearance</strong><small>Give your workspace a softer glow.</small></span><input class="switch" id="setting-theme" type="checkbox" ${dark ? "checked" : ""}></div>
      </div>
      <div class="section-label">AI model</div><div class="surface-card">
        ${status?.notice ? `<div class="banner"><span>↻</span><div><strong>Using an installed Gemma model</strong>${escapeHtml(status.notice)}</div></div>` : ""}
        ${status?.modelAvailable ? "" : `<div class="banner warning"><span>!</span><div><strong>${status?.ok ? "Gemma model setup needed" : "Ollama connection needs attention"}</strong>${escapeHtml(status?.error || "Checking the Ollama connection…")} <button type="button" class="text-button" data-action="show-model-guide">Open setup guide</button></div></div>`}
        <div class="setting-row"><span><strong>Ollama connection</strong><small>${status && status.ok ? "Connected to your local Ollama server." : "Ollama is currently unavailable."}</small></span><span class="pill ${status && status.ok ? "connected" : ""}">${status && status.ok ? "● Connected" : "○ Offline"}</span></div>
        <div class="setting-row"><span><strong>Selected model</strong><small>${modelSource}</small></span><span class="pill">${escapeHtml(status?.model || "None detected")}</span></div>
        <div class="setting-row"><span><strong>Installed Gemma models</strong><small>${installedGemmaModels.length ? escapeHtml(installedGemmaModels.join(", ")) : "No Gemma models detected."}</small></span><span class="pill">${installedGemmaModels.length}</span></div>
        <div class="setting-row"><span><strong>Model availability</strong><small>${status?.modelAvailable ? "Ready to answer your questions." : "Install a Gemma model, then refresh this status."}</small></span><span class="pill ${status?.modelAvailable ? "connected" : ""}">${status?.modelAvailable ? "● Ready" : "○ Not found"}</span></div>
        <div class="setting-row"><span><strong>Check connection</strong><small>Refresh the status of your local model.</small></span><button class="secondary-button" data-action="check-model">Check now</button></div>
      </div>
      <div class="section-label">Your data</div><div class="surface-card">
        <div class="setting-row"><span><strong>Conversations</strong><small>${chats().length} saved in this browser.</small></span><button class="danger-button" data-action="clear-chats">Delete all chats</button></div>
        <div class="setting-row"><span><strong>Local-first by design</strong><small>Chat requests go to your configured Ollama server. No third-party AI API is used.</small></span><span class="pill connected">Private</span></div>
      </div></div>`;
  }
  function formatPlanPrice(amount, currency) {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: amount % 1 === 0 ? 0 : 2
    }).format(amount);
  }
  function upgradePage() {
    const heading = pageHeading("Plans for every kind of curious", "A little more Abeera", "Pick the plan that fits your workflow. All pricing shown here is illustrative.");
    if (state.plansLoading) {
      return `<div class="page-container">${heading}<div class="loading"><span class="spinner"></span>Loading plan details…</div></div>`;
    }
    if (state.plansError) {
      return `<div class="page-container">${heading}<div class="banner warning"><span>!</span><div><strong>Plans couldn't be loaded</strong>${escapeHtml(state.plansError)}</div></div><button class="secondary-button" data-action="reload-plans">Try again</button></div>`;
    }
    if (!state.planConfig) return `<div class="page-container">${heading}<div class="loading">Plan details are not available yet.</div></div>`;

    const { plans, currency, yearlyDiscountPercent, paymentsConfigured } = state.planConfig;
    const cards = plans.map((plan) => {
      const yearly = state.billingCycle === "yearly";
      const price = yearly ? plan.yearlyPrice : plan.monthlyPrice;
      const isFree = plan.id === "free";
      const isActive = isFree;
      const priceText = isFree ? "Free" : formatPlanPrice(price, currency);
      const periodText = isFree ? "always" : yearly ? "per year" : "per month";
      const monthlyEquivalent = yearly && !isFree ? formatPlanPrice(price / 12, currency) : "";
      const cta = isActive ? "Current plan" : paymentsConfigured ? `Continue with ${escapeHtml(plan.name)}` : `Choose ${escapeHtml(plan.name)}`;
      return `<article class="plan-card ${plan.recommended ? "recommended" : ""} ${isActive ? "current" : ""}">
        ${plan.recommended ? `<div class="recommended-ribbon">RECOMMENDED</div>` : ""}
        <div class="plan-card-heading"><div><span class="plan-eyebrow">${escapeHtml(plan.name)} PLAN</span><h2>${escapeHtml(plan.name)}</h2></div>${isActive ? `<span class="current-plan-badge">● Active</span>` : ""}</div>
        <p class="plan-summary">${isFree ? "A welcoming start for everyday questions." : plan.id === "pro" ? "More room for ideas, learning, and creating." : "A powerful workspace for your biggest ambitions."}</p>
        <div class="plan-price"><strong>${priceText}</strong><span>${periodText}</span></div>
        ${monthlyEquivalent ? `<div class="plan-equivalent">${monthlyEquivalent} / month, billed yearly</div>` : `<div class="plan-equivalent">${isFree ? "No payment required" : "&nbsp;"}</div>`}
        <button class="${isActive ? "secondary-button" : "primary-button"} plan-cta" data-select-plan="${escapeHtml(plan.id)}" ${isActive ? "disabled" : ""}>${cta}</button>
        <div class="plan-feature-heading">WHAT'S INCLUDED</div>
        <ul class="plan-feature-list">${plan.features.map((feature) => `<li><span>✓</span>${escapeHtml(feature)}</li>`).join("")}</ul>
        <div class="plan-limits"><span>${Number(plan.limits.messagesPerDay).toLocaleString()} messages/day</span><span>${Number(plan.limits.imagesPerMonth).toLocaleString()} images/month</span><span>Up to ${Number(plan.limits.maxUploadMB).toLocaleString()} MB per file</span></div>
      </article>`;
    }).join("");

    return `<div class="page-container upgrade-page">${heading}
      <div class="billing-row"><div class="billing-toggle" role="group" aria-label="Billing period">
        <button class="${state.billingCycle === "monthly" ? "selected" : ""}" data-billing="monthly" aria-pressed="${state.billingCycle === "monthly"}">Monthly</button>
        <button class="${state.billingCycle === "yearly" ? "selected" : ""}" data-billing="yearly" aria-pressed="${state.billingCycle === "yearly"}">Yearly</button>
      </div><span class="billing-savings">Save ${Number(yearlyDiscountPercent)}% with yearly billing</span></div>
      <div class="plan-grid">${cards}</div>
      <section class="manage-subscription"><div class="manage-plan-icon">✦</div><div class="manage-plan-copy"><span class="plan-eyebrow">YOUR SUBSCRIPTION</span><h2>Manage subscription</h2><p><strong>Current plan: Free.</strong> ${paymentsConfigured ? "Your billing portal is provided by the configured payment service." : "This installation is in demo billing mode. No paid subscription or payment provider is connected."}</p></div><button class="secondary-button" data-action="manage-subscription">Manage subscription</button></section>
      <div class="pricing-disclaimer">Demo pricing only · No payment is collected and paid plans are not activated here. A secure checkout must be configured by the site owner before upgrades can be purchased.</div>
    </div>`;
  }
  async function loadPlans() {
    state.plansLoading = true;
    state.plansError = null;
    render();
    try {
      state.planConfig = await api("/api/plans");
    } catch (error) {
      state.plansError = error.message;
    } finally {
      state.plansLoading = false;
      if (state.page === "upgrade") render();
    }
  }
  function render() {
    const views = { chat: chatPage, search: searchPage, images: imagesPage, tasks: tasksPage, library: libraryPage, plugins: pluginPage, explore: explorePage, projects: projectsPage, settings: settingsPage, upgrade: upgradePage };
    $("#view-root").innerHTML = (views[state.page] || chatPage)();
    $("#top-title").textContent = titleFor(state.page);
    $("#plugin-count").textContent = activePlugins().length || "";
    if (state.page === "library") loadLibrary();
    if (state.page === "chat") {
      const scroll = $("#chat-scroll");
      if (scroll) scroll.scrollTop = scroll.scrollHeight;
      const input = $("#chat-input");
      if (input) input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight,150)}px`; });
    }
  }
  async function checkHealth(forceRefresh = false) {
    try {
      state.health = await api(`/api/health${forceRefresh ? "?refresh=1" : ""}`);
    } catch (error) {
      state.health = { ok: false, modelAvailable: false, error: error.message };
    }
    const status = $("#model-status");
    if (!status) return;
    status.className = `model-status ${state.health.modelAvailable ? "online" : "offline"}`;
    const statusLabel = state.health.modelAvailable
      ? `${state.health.model} ready`
      : state.health.ok
        ? "Gemma model not found"
        : "Ollama unavailable";
    status.innerHTML = `<span class="status-dot"></span><span>${escapeHtml(statusLabel)}</span>`;
    const chatWarning = $("#chat-model-warning");
    if (chatWarning) chatWarning.outerHTML = chatModelWarningMarkup();
    if (state.page === "settings" || state.page === "images") render();
  }
  function beginChatFromSearch(chatId) {
    state.activeChatId = chatId;
    state.page = "chat";
    state.searchQuery = "";
    state.projectFilter = null;
    renderChatList();
    render();
  }
  function getCurrentChat() { return chats().find((chat) => chat.id === state.activeChatId); }
  function saveCurrentMessages(list) {
    saveMessagesForChat(state.activeChatId, list);
  }
  function saveMessagesForChat(chatId, list) {
    const all = chats();
    const chat = all.find((item) => item.id === chatId);
    if (chat) { chat.messages = list; saveChats(all); }
  }
  function makeStreamRenderer() {
    const area = $("#chat-scroll");
    let textNode = null;
    return (content) => {
      if (!area.isConnected) return;
      $("#typing-indicator")?.remove();
      if (!textNode || !textNode.parentElement?.isConnected) {
        area.insertAdjacentHTML("beforeend", `<article class="message assistant" id="streaming-message"><span class="message-avatar">✳</span><div class="message-body"><div class="message-label">Abeera</div><div class="message-content"></div></div></article>`);
        textNode = document.createTextNode("");
        $("#streaming-message .message-content").append(textNode);
      }
      textNode.appendData(content);
      area.scrollTop = area.scrollHeight;
    };
  }
  async function sendMessage(text) {
    const content = text.trim();
    if (!content || state.sending) return;
    let chat = getCurrentChat();
    if (!chat) {
      const created = { id: crypto.randomUUID(), title: content.slice(0, 42), messages: [], createdAt: new Date().toISOString(), projectId: state.projectFilter || null };
      const all = chats(); all.unshift(created); saveChats(all); state.activeChatId = created.id; chat = created;
    }
    const chatId = chat.id;
    const history = [...chat.messages, { role: "user", content }];
    if (chat.messages.length === 0 && chat.title === "New chat") chat.title = content.replace(/\s+/g," ").slice(0,42) || "New chat";
    saveMessagesForChat(chatId, history);
    state.attachedFiles = [];
    state.sending = true;
    render();
    const area = $("#chat-scroll");
    area.insertAdjacentHTML("beforeend", `<div class="message assistant" id="typing-indicator"><span class="message-avatar">✳</span><div class="message-body"><div class="message-label">Abeera is thinking</div><div class="typing-dots"><i></i><i></i><i></i></div></div></div>`);
    area.scrollTop = area.scrollHeight;
    try {
      const renderToken = makeStreamRenderer();
      const result = await streamChat(history.slice(-40).map(({ role, content: message }) => ({ role, content: message })), renderToken);
      $("#typing-indicator")?.remove();
      const updated = [...history, { role: "assistant", content: result.message }];
      saveMessagesForChat(chatId, updated);
      render();
    } catch (error) {
      $("#typing-indicator")?.remove();
      saveMessagesForChat(chatId, history);
      render();
      toast(error.message, true);
    } finally {
      state.sending = false;
      const send = $("#send-button");
      if (send) send.disabled = false;
      $$(".message-actions button[data-regenerate]").forEach((button) => { button.disabled = false; });
      $("#chat-input")?.focus();
    }
  }
  function openModal(title, body, onSubmit, submitLabel = "Save") {
    $("#modal-root").innerHTML = `<div class="modal-backdrop"><form class="modal" id="modal-form"><div class="modal-header"><h2>${title}</h2><button type="button" class="icon-button" data-close-modal aria-label="Close dialog">×</button></div>${body}<div class="modal-actions"><button type="button" class="secondary-button" data-close-modal>Cancel</button><button type="submit" class="primary-button">${submitLabel}</button></div></form></div>`;
    const first = $("input,textarea", $("#modal-form"));
    first?.focus();
    $("#modal-form").addEventListener("submit", (event) => {
      event.preventDefault();
      onSubmit(new FormData(event.currentTarget));
    });
  }
  function closeModal() { $("#modal-root").innerHTML = ""; }
  function projectModal(project = null) {
    openModal(project ? "Edit project" : "Create a project", `<div class="form-control"><label for="project-name">Project name</label><input id="project-name" name="name" maxlength="60" required value="${escapeHtml(project?.name || "")}" placeholder="e.g. Learning Spanish"></div><div class="form-control"><label for="project-description">Description <span style="color:var(--muted)">(optional)</span></label><textarea id="project-description" name="description" maxlength="180" placeholder="What are you working on?">${escapeHtml(project?.description || "")}</textarea></div>`, (form) => {
      const list = projects();
      const record = { id: project?.id || crypto.randomUUID(), name: form.get("name").trim(), description: form.get("description").trim() };
      if (!record.name) return;
      if (project) list[list.findIndex((item) => item.id === project.id)] = record; else list.unshift(record);
      write(STORE.projects,list); closeModal(); render(); toast(project ? "Project updated." : "Project created.");
    }, project ? "Save changes" : "Create project");
  }
  function taskModal(task = null) {
    const date = task ? new Date(task.when) : new Date(Date.now()+3600000);
    const localDate = new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
    openModal(task ? "Edit reminder" : "New reminder", `<div class="form-control"><label for="task-title">Reminder</label><input id="task-title" name="title" maxlength="100" required value="${escapeHtml(task?.title || "")}" placeholder="What would you like to remember?"></div><div class="form-control"><label for="task-when">Date and time</label><input id="task-when" name="when" type="datetime-local" value="${localDate}" required></div><div class="form-control"><label for="task-note">Note <span style="color:var(--muted)">(optional)</span></label><input id="task-note" name="note" maxlength="160" value="${escapeHtml(task?.note || "")}" placeholder="Add a little context"></div>`, async (form) => {
      const when = new Date(form.get("when"));
      if (Number.isNaN(when.getTime()) || when <= new Date()) return toast("Choose a time in the future.", true);
      const list = tasks(); const record = { id: task?.id || crypto.randomUUID(), title: form.get("title").trim(), note: form.get("note").trim(), when: when.toISOString(), notified: false };
      if (task) list[list.findIndex((item) => item.id === task.id)] = record; else list.push(record);
      write(STORE.tasks,list);
      if (!task && "Notification" in window && Notification.permission === "default") {
        await Notification.requestPermission();
      }
      closeModal(); render(); scheduleTasks();
      const notificationsAvailable = "Notification" in window && Notification.permission === "granted";
      toast(notificationsAvailable || !("Notification" in window)
        ? (task ? "Reminder updated." : "Reminder scheduled.")
        : "Reminder saved. Allow browser notifications to receive alerts.");
    }, task ? "Save reminder" : "Schedule reminder");
  }
  function imagePromptModal() {
    openModal("Create an image", `<p style="font-size:10px;color:var(--muted);line-height:1.6">Describe the image you want. Generation runs on your configured local ComfyUI server.</p><div class="form-control"><label for="image-prompt">Image prompt</label><textarea id="image-prompt" name="prompt" maxlength="1000" required placeholder="A sunlit greenhouse filled with wildflowers, soft morning light..."></textarea></div><div id="image-generation-status"></div>`, async (form) => {
      const button = $("button[type=submit]", $("#modal-form"));
      button.disabled = true; button.innerHTML = `<span class="spinner"></span> Creating…`;
      try {
        const result = await api("/api/images",{method:"POST",body:JSON.stringify({prompt:form.get("prompt")})});
        state.images.unshift(result); closeModal(); setPage("images"); toast("Your image is ready.");
      } catch (error) {
        button.disabled = false; button.textContent = "Try again";
        $("#image-generation-status").innerHTML = `<div class="banner warning">${escapeHtml(error.message)}</div>`;
      }
    },"Generate image");
  }
  function deleteChat(id) {
    if (!confirm("Delete this conversation? This can't be undone.")) return;
    saveChats(chats().filter((chat)=>chat.id!==id));
    if(state.activeChatId===id) state.activeChatId=null;
    render(); toast("Conversation deleted.");
  }
  function renameChat(id) {
    const chat=chats().find((item)=>item.id===id); if(!chat)return;
    openModal("Rename conversation",`<div class="form-control"><label for="chat-title">Conversation name</label><input id="chat-title" name="title" maxlength="60" required value="${escapeHtml(chat.title)}"></div>`,(form)=>{
      const title=form.get("title").trim(); if(!title)return;
      const all=chats(); all.find((item)=>item.id===id).title=title; saveChats(all); closeModal(); render(); toast("Conversation renamed.");
    },"Rename");
  }
  const DB_NAME = "abeera-library";
  function openLibraryDb() {
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open(DB_NAME,1);
      request.onupgradeneeded=()=>request.result.createObjectStore("files",{keyPath:"id"});
      request.onsuccess=()=>resolve(request.result); request.onerror=()=>reject(request.error);
    });
  }
  async function libraryRequest(mode, action) {
    const db=await openLibraryDb();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("files",mode); const request=action(tx.objectStore("files"));
      request.onsuccess=()=>resolve(request.result); request.onerror=()=>reject(request.error);
      tx.oncomplete=()=>db.close(); tx.onerror=()=>reject(tx.error);
    });
  }
  async function loadLibrary() {
    const content=$("#library-content"); if(!content)return;
    try {
      const files=await libraryRequest("readonly",(store)=>store.getAll());
      if($("#library-content")!==content)return;
      content.innerHTML=files.length?files.sort((a,b)=>b.addedAt.localeCompare(a.addedAt)).map((file)=>`<div class="file-item"><span class="file-icon">${file.type.startsWith("image/")?"▧":file.type==="application/pdf"?"▣":"≡"}</span><span class="item-copy"><strong>${escapeHtml(file.name)}</strong><small>${(file.size/1024).toFixed(1)} KB · Added ${formatDate(file.addedAt)}</small></span><span class="item-actions"><button data-open-file="${file.id}">Open</button><button data-delete-file="${file.id}">Delete</button></span></div>`).join(""):emptyState("▤","Your library is ready","Add a PDF, note, or image to keep it safe on this device.","<button class='secondary-button' data-action='upload-file'>Add your first file</button>");
    } catch { content.innerHTML=emptyState("!", "Library unavailable","This browser could not open local file storage."); }
  }
  async function importFiles(fileList) {
    const allowed = [...fileList];
    for(const file of allowed) {
      const ext=file.name.split(".").pop().toLowerCase();
      if(!["pdf","txt"].includes(ext)&&!file.type.startsWith("image/")) { toast(`${file.name}: only PDF, TXT, and image files are supported.`,true); continue; }
      if(file.size>20*1024*1024) { toast(`${file.name} is larger than 20 MB.`,true); continue; }
      try { await libraryRequest("readwrite",(store)=>store.put({id:crypto.randomUUID(),name:file.name,type:file.type||"application/octet-stream",size:file.size,addedAt:new Date().toISOString(),blob:file})); }
      catch { toast("Could not save this file in browser storage.",true); }
    }
    if(state.page==="library") loadLibrary();
    else toast("File saved to your library.");
  }
  async function openLibraryFile(id) {
    try {
      const file=await libraryRequest("readonly",(store)=>store.get(id));
      if(!file) return toast("File not found.",true);
      const url=URL.createObjectURL(file.blob); const opened=window.open(url,"_blank","noopener");
      if(!opened) { const link=document.createElement("a");link.href=url;link.download=file.name;link.click(); }
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    } catch { toast("Could not open this file.",true); }
  }
  async function removeLibraryFile(id) {
    try { await libraryRequest("readwrite",(store)=>store.delete(id)); loadLibrary(); toast("File removed from your library."); }
    catch { toast("Could not delete this file.",true); }
  }
  function scheduleTasks() {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const currentTime = Date.now();
    const list = tasks();
    let updated = false;
    list.forEach((task) => {
      if (!task.notified && new Date(task.when).getTime() <= currentTime) {
        new Notification("Abeera reminder", { body: task.title });
        task.notified = true;
        updated = true;
      }
    });
    if (updated) write(STORE.tasks, list);
  }
  async function refreshImagesAndRender() { await loadImages(); if(state.page==="images")render(); }

  document.addEventListener("click", async (event) => {
    const target=event.target.closest("[data-page],[data-action],[data-billing],[data-select-plan],[data-open-chat],[data-delete-chat],[data-rename-chat],[data-suggestion],[data-copy-message],[data-regenerate],[data-close-modal],[data-toggle-plugin],[data-open-project],[data-edit-project],[data-delete-project],[data-edit-task],[data-delete-task],[data-delete-image],[data-download-image],[data-open-file],[data-delete-file],[data-remove-attachment]");
    if(!target)return;
    if(target.dataset.page){setPage(target.dataset.page);return;}
    if(target.dataset.billing){
      state.billingCycle=target.dataset.billing;
      render();
      return;
    }
    if(target.dataset.selectPlan){
      const plan=state.planConfig?.plans.find((item)=>item.id===target.dataset.selectPlan);
      if(!plan)return;
      openModal(`${escapeHtml(plan.name)} plan`, `<div class="banner warning"><span>ⓘ</span><div><strong>No payment was made</strong>This installation has no secure payment provider configured. Your active plan remains Free. These prices are for demonstration only; contact the site owner to enable paid subscriptions.</div></div>`, closeModal, "Got it");
      return;
    }
    if(target.dataset.action){
      switch(target.dataset.action){
        case "new-chat":state.projectFilter=null;state.openProjectId=null;makeChat();break;
        case "new-project":projectModal();break;
        case "new-task":taskModal();break;
        case "image-prompt":imagePromptModal();break;
        case "upload-file":$("#library-file-input")?.click();break;
        case "start-project-chat":state.projectFilter=state.openProjectId;state.openProjectId=null;state.activeChatId=null;state.page="chat";render();break;
        case "back-projects":state.openProjectId=null;render();break;
        case "check-model":await checkHealth(true);toast(state.health.modelAvailable?"Your model is ready.":state.health.error||"Model is unavailable.",!state.health.modelAvailable);break;
        case "show-model-guide":{
          const models=state.health?.installedGemmaModels||[];
          openModal("Ollama model setup", `<p class="subscription-modal-copy">${escapeHtml(state.health?.error||"Abeera AI could not find a usable Gemma model.")}</p><ol class="model-guide-steps"><li>Make sure the Ollama app is installed and running.</li><li>In your Abeera AI project folder, double-click <strong>Download Gemma Model.bat</strong> and wait for it to finish.</li><li>Return here and select <strong>Check now</strong>. Abeera will detect the installed model name automatically.</li></ol>${models.length?`<p class="subscription-modal-copy">Detected Gemma models: ${escapeHtml(models.join(", "))}</p>`:""}`, closeModal, "Got it");
          break;
        }
        case "manage-subscription":openModal("No paid subscription", `<p class="subscription-modal-copy">You are currently using the Free plan. There is no paid subscription to manage, and no payment provider is connected to this installation.</p>`, closeModal, "Close");break;
        case "reload-plans":state.planConfig=null;state.plansError=null;loadPlans();break;
        case "clear-chats":if(confirm("Delete every saved conversation? This can't be undone.")){write(STORE.chats,[]);state.activeChatId=null;renderChatList();render();toast("All conversations deleted.");}break;
      }return;
    }
    if(target.dataset.openChat){beginChatFromSearch(target.dataset.openChat);return;}
    if(target.dataset.deleteChat){deleteChat(target.dataset.deleteChat);return;}
    if(target.dataset.renameChat){renameChat(target.dataset.renameChat);return;}
    if(target.dataset.suggestion){const input=$("#chat-input");if(input){input.value=target.dataset.suggestion;input.focus();}return;}
    if(target.dataset.copyMessage!==undefined){
      const message=getCurrentChat()?.messages[Number(target.dataset.copyMessage)];
      if(message)try{await navigator.clipboard.writeText(message.content);toast("Response copied.");}catch{toast("Clipboard access is unavailable.",true);}
      return;
    }
    if(target.dataset.regenerate!==undefined){
      const chat=getCurrentChat();if(!chat||state.sending)return;
      const index=Number(target.dataset.regenerate);const messages=chat.messages.slice(0,index);
      if(!messages.length||messages[messages.length-1].role!=="user")return;
      saveCurrentMessages(messages);render();await requestRegeneration(messages, chat.id);return;
    }
    if(target.hasAttribute("data-close-modal")){closeModal();return;}
    if(target.dataset.togglePlugin){
      const list=activePlugins();const index=list.indexOf(target.dataset.togglePlugin);
      if(index<0)list.push(target.dataset.togglePlugin);else list.splice(index,1);
      write(STORE.plugins,list);render();toast(index<0?"Plugin preference enabled.":"Plugin preference disabled.");return;
    }
    if(target.dataset.openProject){
      const project=projects().find((item)=>item.id===target.dataset.openProject);
      if(project){state.openProjectId=project.id;state.page="projects";render();}
      return;
    }
    if(target.dataset.editProject){projectModal(projects().find((item)=>item.id===target.dataset.editProject));return;}
    if(target.dataset.deleteProject){
      if(!confirm("Delete this project? Its conversations will be kept outside the project."))return;
      const id=target.dataset.deleteProject;write(STORE.projects,projects().filter((item)=>item.id!==id));
      const all=chats();all.forEach((chat)=>{if(chat.projectId===id)chat.projectId=null;});write(STORE.chats,all);render();toast("Project deleted.");return;
    }
    if(target.dataset.editTask){taskModal(tasks().find((item)=>item.id===target.dataset.editTask));return;}
    if(target.dataset.deleteTask){write(STORE.tasks,tasks().filter((item)=>item.id!==target.dataset.deleteTask));render();toast("Reminder deleted.");return;}
    if(target.dataset.deleteImage){
      try{await api(`/api/images/${encodeURIComponent(target.dataset.deleteImage)}`,{method:"DELETE"});await refreshImagesAndRender();toast("Image deleted.");}catch(error){toast(error.message,true);}return;
    }
    if(target.dataset.downloadImage){
      const image=state.images.find((item)=>item.id===target.dataset.downloadImage);
      if(image){const link=document.createElement("a");link.href=image.url;link.download=`abeera-${image.id}.png`;link.click();}return;
    }
    if(target.dataset.openFile){openLibraryFile(target.dataset.openFile);return;}
    if(target.dataset.deleteFile){removeLibraryFile(target.dataset.deleteFile);return;}
    if(target.dataset.removeAttachment!==undefined){state.attachedFiles.splice(Number(target.dataset.removeAttachment),1);render();}
  });
  async function requestRegeneration(messages, chatId) {
    state.sending=true;render();
    $("#chat-scroll").insertAdjacentHTML("beforeend",`<div class="message assistant" id="typing-indicator"><span class="message-avatar">✳</span><div class="message-body"><div class="message-label">Abeera is thinking</div><div class="typing-dots"><i></i><i></i><i></i></div></div></div>`);
    try{
      const result=await streamChat(messages,makeStreamRenderer());
      const full=[...messages,{role:"assistant",content:result.message}];saveMessagesForChat(chatId,full);render();
    }catch(error){$("#typing-indicator")?.remove();saveMessagesForChat(chatId,messages);render();toast(error.message,true);}
    finally{
      state.sending=false;
      const send=$("#send-button");
      if(send)send.disabled=false;
      $$(".message-actions button[data-regenerate]").forEach((button)=>{button.disabled=false;});
    }
  }
  document.addEventListener("submit",(event)=>{
    if(event.target.id!=="chat-form")return;
    event.preventDefault();
    if(state.sending)return;
    const input=$("#chat-input");
    if(state.attachedFiles.length){toast("Files are saved in Library. File-aware chat is not available in this local model setup.",true);return;}
    sendMessage(input.value);input.value="";input.style.height="auto";
  });
  document.addEventListener("keydown",(event)=>{
    if(event.target.id==="chat-input"&&event.key==="Enter"&&!event.shiftKey){event.preventDefault();$("#chat-form").requestSubmit();}
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==="k"){event.preventDefault();makeChat();}
    if(event.key==="Escape")closeModal();
  });
  document.addEventListener("input",(event)=>{
    if(event.target.id==="search-input"){state.searchQuery=event.target.value;const cursor=event.target.selectionStart;render();const next=$("#search-input");next.focus();next.setSelectionRange(cursor,cursor);}
  });
  document.addEventListener("change",async (event)=>{
    if(event.target.id==="setting-theme"){setTheme(event.target.checked?"dark":"light");render();return;}
    if(event.target.id==="library-file-input"){await importFiles(event.target.files);event.target.value="";return;}
    if(event.target.id==="chat-file-input"){
      const files=[...event.target.files];event.target.value="";
      await importFiles(files);
      state.attachedFiles=files.map((file)=>({name:file.name}));
      render();
    }
  });
  function setTheme(theme){document.body.classList.toggle("dark",theme==="dark");localStorage.setItem(STORE.theme,theme);$("#theme-toggle").textContent=theme==="dark"?"☀":"☾";}
  $("#theme-toggle").addEventListener("click",()=>{setTheme(document.body.classList.contains("dark")?"light":"dark");if(state.page==="settings")render();});
  $("#sidebar-toggle").addEventListener("click",()=>document.body.classList.toggle("sidebar-collapsed"));
  $("#mobile-menu").addEventListener("click",()=>$("#sidebar").classList.toggle("mobile-open"));
  document.addEventListener("click",(event)=>{
    if(event.target.closest("#attach-button"))$("#chat-file-input")?.click();
    if(event.target.classList.contains("modal-backdrop"))closeModal();
  });
  document.addEventListener("click",(event)=>{
    if(event.target.closest("[data-action='clear-search']")){state.searchQuery="";state.activeChatId=null;setPage("chat");}
  });
  window.addEventListener("storage",(event)=>{if(Object.values(STORE).includes(event.key))render();});

  setTheme(read(STORE.theme,"light"));
  renderChatList();
  render();
  checkHealth();
  scheduleTasks();
  let taskCheckTimer = setInterval(scheduleTasks, 30000);
  window.addEventListener("beforeunload", () => clearInterval(taskCheckTimer));
})();
