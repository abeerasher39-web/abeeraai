
const { app, BrowserWindow, dialog, shell } = require("electron");
const path = require("node:path");

let server;
let mainWindow;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady()
    .then(startApplication)
    .catch((error) => {
      dialog.showErrorBox("Abeera AI could not start", error.message);
      app.quit();
    });
}

async function startApplication() {
  const userDataDirectory = app.getPath("userData");
  require("dotenv").config({ path: path.join(userDataDirectory, ".env") });
  process.env.NODE_ENV = process.env.NODE_ENV || "production";
  process.env.ABEERA_DATA_DIR = path.join(userDataDirectory, "data");

  const { startServer } = require("../server");
  server = await new Promise((resolve, reject) => {
    const backend = startServer({ port: 0 });
    backend.once("listening", () => resolve(backend));
    backend.once("error", reject);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The local web server did not provide a usable address.");
  }

  createWindow(address.port);
}

function createWindow(port) {
  const origin = `http://127.0.0.1:${port}`;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 760,
    minHeight: 600,
    show: false,
    backgroundColor: "#111118",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`${origin}/`)) return { action: "allow" };
    if (url.startsWith("https://") || url.startsWith("http://")) shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin === origin) return;
    event.preventDefault();
    if (url.startsWith("https://") || url.startsWith("http://")) shell.openExternal(url);
  });

  mainWindow.loadURL(origin).catch((error) => {
    dialog.showErrorBox("Abeera AI could not load", error.message);
    app.quit();
  });
}

app.on("before-quit", () => {
  if (!server) return;
  server.close();
  if (typeof server.closeAllConnections === "function") server.closeAllConnections();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
