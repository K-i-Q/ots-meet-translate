import { app, BrowserWindow, systemPreferences } from "electron";
import { startLocalApi, type LocalApiServer } from "./api";
import { configureRendererPermissions, createMainWindow } from "./window";

let localApi: LocalApiServer | undefined;

async function bootstrap(): Promise<void> {
  localApi = await startLocalApi();
  configureRendererPermissions();
  if (process.platform === "darwin") {
    await systemPreferences.askForMediaAccess("microphone");
  }
  createMainWindow();
}

const singleInstanceLock = app.requestSingleInstanceLock();

if (!singleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();

    if (window) {
      if (window.isMinimized()) {
        window.restore();
      }

      window.focus();
    }
  });

  app.whenReady().then(bootstrap).catch((error: unknown) => {
    console.error("Failed to start OTS Meet Translate", error);
    app.quit();
  });
}

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createMainWindow();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", (event) => {
  if (!localApi) {
    return;
  }

  event.preventDefault();
  const api = localApi;
  localApi = undefined;

  api
    .close()
    .catch((error: unknown) => {
      console.error("Failed to stop local API", error);
    })
    .finally(() => {
      app.quit();
    });
});
