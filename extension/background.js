const OFFSCREEN_DOCUMENT = "offscreen.html";
const WS_URL = "ws://127.0.0.1:45433/meet-tab-audio";
const MEET_ORIGIN = "https://meet.google.com";

const BADGES = {
  off: { text: "OFF", color: "#5f6368", title: "OTS Meet Capture: stopped" },
  wait: {
    text: "WAIT",
    color: "#f29900",
    title: "OTS Meet Capture: capturing, waiting for local app",
  },
  on: { text: "ON", color: "#188038", title: "OTS Meet Capture: translating return audio" },
  err: { text: "ERR", color: "#d93025", title: "OTS Meet Capture: error" },
};

chrome.runtime.onInstalled.addListener(() => {
  setBadge("off").catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  setBadge("off").catch(console.error);
});

chrome.action.onClicked.addListener((tab) => {
  runAction(async () => {
    const status = await getOffscreenStatus();

    if (status.active) {
      await stopCapture("action-toggle");
      return;
    }

    await startCaptureForTab(tab, "action-click");
  });
});

chrome.commands.onCommand.addListener((command) => {
  runAction(async () => {
    if (command === "start-capture") {
      const tab = await getActiveTab();
      await startCaptureForTab(tab, "command");
      return;
    }

    if (command === "stop-capture") {
      await stopCapture("command");
      return;
    }

    if (command === "capture-status") {
      const status = await getOffscreenStatus();
      console.info("[OTS Meet Capture] status", status);
      await updateBadgeFromStatus(status);
    }
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== "background") {
    return false;
  }

  handleBackgroundMessage(message)
    .then((response) => sendResponse({ ok: true, ...response }))
    .catch((error) => {
      const serialized = serializeError(error);
      console.error("[OTS Meet Capture]", serialized);
      setBadge("err", serialized.message).catch(console.error);
      sendResponse({ ok: false, error: serialized });
    });

  return true;
});

chrome.tabCapture.onStatusChanged.addListener((info) => {
  if (info.status === "error") {
    setBadge("err", `Chrome tabCapture reported an error for tab ${info.tabId}`).catch(console.error);
  }
});

async function handleBackgroundMessage(message) {
  if (message.type === "status-event") {
    await updateBadgeFromStatus(message.status);
    return { received: true };
  }

  if (message.type !== "control") {
    throw new Error(`Unsupported background message type: ${message.type}`);
  }

  if (message.command === "start") {
    const tab = message.tabId ? await chrome.tabs.get(message.tabId) : await getActiveTab();
    return startCaptureForTab(tab, "runtime-message");
  }

  if (message.command === "stop") {
    return stopCapture("runtime-message");
  }

  if (message.command === "status") {
    const status = await getOffscreenStatus();
    await updateBadgeFromStatus(status);
    return { status };
  }

  throw new Error(`Unsupported control command: ${message.command}`);
}

async function runAction(action) {
  try {
    await action();
  } catch (error) {
    const serialized = serializeError(error);
    console.error("[OTS Meet Capture]", serialized);
    await setBadge("err", serialized.message);
  }
}

async function startCaptureForTab(tab, trigger) {
  validateMeetTab(tab);

  await setBadge("wait", "Requesting Google Meet tab audio capture");
  const hadOffscreenDocument = await hasOffscreenDocument();
  await ensureOffscreenDocument();

  if (hadOffscreenDocument) {
    const existingStatus = await getOffscreenStatus();
    if (existingStatus.active) {
      await sendOffscreenMessage({
        target: "offscreen",
        type: "control",
        command: "stop",
        reason: "restart",
      });
    }
  }

  const streamId = await chrome.tabCapture.getMediaStreamId({
    targetTabId: tab.id,
  });

  const response = await sendOffscreenMessageWithRetry({
    target: "offscreen",
    type: "control",
    command: "start",
    streamId,
    wsUrl: WS_URL,
    tab: {
      id: tab.id,
      url: tab.url || "",
      title: tab.title || "",
    },
    trigger,
    requestedAt: new Date().toISOString(),
  });

  if (!response.ok) {
    throw response.error ? new Error(response.error.message) : new Error("Offscreen capture failed to start");
  }

  await updateBadgeFromStatus(response.status);
  return { status: response.status };
}

async function sendOffscreenMessageWithRetry(message) {
  let lastError;

  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      return await sendOffscreenMessage(message);
    } catch (error) {
      lastError = error;
    }

    await delay(50);
  }

  throw lastError || new Error("Offscreen document did not respond.");
}

async function stopCapture(reason) {
  if (!(await hasOffscreenDocument())) {
    await setBadge("off");
    return { status: { active: false, status: "stopped", reason } };
  }

  const response = await sendOffscreenMessage({
    target: "offscreen",
    type: "control",
    command: "stop",
    reason,
  });

  await setBadge("off");
  return { status: response.status || { active: false, status: "stopped", reason } };
}

async function getOffscreenStatus() {
  if (!(await hasOffscreenDocument())) {
    return { active: false, status: "stopped" };
  }

  try {
    const response = await sendOffscreenMessage({
      target: "offscreen",
      type: "control",
      command: "status",
    });

    if (response.ok) {
      return response.status;
    }

    return {
      active: false,
      status: "error",
      error: response.error || { message: "Offscreen status request failed" },
    };
  } catch (error) {
    return {
      active: false,
      status: "error",
      error: serializeError(error),
    };
  }
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    return;
  }

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT,
    reasons: ["USER_MEDIA"],
    justification: "Capture Google Meet tab audio and play translated Portuguese return audio locally.",
  });
}

async function hasOffscreenDocument() {
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_DOCUMENT)],
    });
    return contexts.length > 0;
  }

  if (chrome.offscreen.hasDocument) {
    return chrome.offscreen.hasDocument();
  }

  return false;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    throw new Error("No active tab found.");
  }
  return tab;
}

function validateMeetTab(tab) {
  if (!tab || typeof tab.id !== "number") {
    throw new Error("Open a Google Meet tab before starting capture.");
  }

  let url;
  try {
    url = new URL(tab.url || "");
  } catch {
    throw new Error("The active tab URL is not available. Click the extension icon from a Google Meet tab.");
  }

  if (url.origin !== MEET_ORIGIN) {
    throw new Error("Capture is restricted to active tabs on https://meet.google.com.");
  }
}

function sendOffscreenMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const lastError = chrome.runtime.lastError;
      if (lastError) {
        reject(new Error(lastError.message));
        return;
      }

      resolve(response || { ok: false, error: { message: "No response from offscreen document" } });
    });
  });
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function updateBadgeFromStatus(status) {
  if (!status || status.status === "stopped") {
    await setBadge("off");
    return;
  }

  if (status.status === "error") {
    await setBadge("err", status.error?.message || "Capture error");
    return;
  }

  if (["capturing", "connected", "translating"].includes(status.status)) {
    await setBadge("on");
    return;
  }

  if (
    status.active ||
    ["requesting-session", "connecting", "waiting-for-app"].includes(status.status)
  ) {
    await setBadge("wait", status.error?.message || "Connecting return translation");
    return;
  }

  await setBadge("off");
}

async function setBadge(kind, detail) {
  const badge = BADGES[kind] || BADGES.off;
  await chrome.action.setBadgeText({ text: badge.text });
  await chrome.action.setBadgeBackgroundColor({ color: badge.color });
  await chrome.action.setTitle({ title: detail ? `${badge.title}: ${detail}` : badge.title });
}

function serializeError(error) {
  return {
    name: error?.name || "Error",
    message: error?.message || String(error),
    stack: error?.stack,
  };
}
