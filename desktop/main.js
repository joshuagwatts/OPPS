const { app, BrowserWindow, shell } = require("electron");
const path = require("path");

function create() {
  const win = new BrowserWindow({
    width: 1100,
    height: 780,
    minWidth: 400,
    minHeight: 640,
    backgroundColor: "#0c0a08",
    title: "OPPS",
    autoHideMenuBar: process.platform !== "darwin",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.setUserAgent(`${win.webContents.getUserAgent()} OPPS/${app.getVersion()}`);
  win.loadFile(path.join(__dirname, "..", "www", "index.html"));
}

const locked = app.requestSingleInstanceLock();
if (!locked) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(create);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) create();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
