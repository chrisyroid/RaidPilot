// ───────────────────────────────────────────────────────────────────────────────
// content.js — RaidPilot (MV3)  •  logs gated by verboseLogs
// ───────────────────────────────────────────────────────────────────────────────
let verboseLogs = false;
function setVerboseState(v) { verboseLogs = !!v; }
chrome.storage.local.get("verboseLogs", ({ verboseLogs: v }) => setVerboseState(v));
chrome.storage.onChanged.addListener((changes) => {
  if (Object.prototype.hasOwnProperty.call(changes, "verboseLogs")) setVerboseState(!!changes.verboseLogs.newValue);
});
const NS = "[RaidPilot]";
const log  = (...args) => { if (verboseLogs) console.log(NS, ...args); };
const warn = (...args) => { if (verboseLogs) console.warn(NS, ...args); };
const err  = (...args) => { if (verboseLogs) console.error(NS, ...args); };

function sendMessageSafe(payload, { retries = 2, delayMs = 250 } = {}) {
  return new Promise((resolve) => {
    const tryOnce = (attempt) => {
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          const lastErr = chrome.runtime.lastError;
          if (lastErr) {
            const msg = lastErr.message || "";
            if (attempt < retries && /context invalidated|Receiving end does not exist/i.test(msg)) {
              setTimeout(() => tryOnce(attempt + 1), delayMs);
              return;
            }
            resolve({ ok: false, error: msg || "sendMessage failed" });
            return;
          }
          resolve(res);
        });
      } catch (e) {
        if (attempt < retries) { setTimeout(() => tryOnce(attempt + 1), delayMs); return; }
        resolve({ ok: false, error: e.message || "sendMessage threw" });
      }
    };
    tryOnce(0);
  });
}

function getChannelLoginFromUrl() {
  const parts = location.pathname.split("/").filter(Boolean);
  return parts[0] || "";
}

function createRaidButton() {
  const btn = document.createElement("button");
  btn.dataset.raidButton = "1";
  btn.textContent = "Raid";
  Object.assign(btn.style, {
    marginLeft: "7px",
    backgroundColor: "gray",
    color: "#ccc",
    border: "none",
    borderRadius: "9000px",
    padding: "6px 12px",
    fontWeight: "600",
    cursor: "not-allowed"
  });
  btn.disabled = true;

  btn.addEventListener("mouseenter", () => { if (!btn.disabled) btn.style.backgroundColor = "#bb1411"; });
  btn.addEventListener("mouseleave", () => { if (!btn.disabled) btn.style.backgroundColor = "#eb0400"; });
  btn.addEventListener("mousedown",  () => { if (!btn.disabled) btn.style.backgroundColor = "#971614"; });
  btn.addEventListener("mouseup",    () => { if (!btn.disabled) btn.style.backgroundColor = "#bb1411"; });

  function setEnabled(enabled) {
    btn.disabled = !enabled;
    if (enabled) {
      btn.style.backgroundColor = "#eb0400";
      btn.style.color = "#fff";
      btn.style.cursor = "pointer";
      log("🟢 Raid button enabled");
    } else {
      btn.style.backgroundColor = "gray";
      btn.style.color = "#ccc";
      btn.style.cursor = "not-allowed";
      log("🔘 Raid button disabled");
    }
  }

  btn.addEventListener("click", async () => {
    if (btn.disabled) return;
    const channelLogin = getChannelLoginFromUrl();
    if (!channelLogin) return warn("Cannot resolve channel login");
    setEnabled(false);
    const res = await sendMessageSafe({ action: "raid", targetLogin: channelLogin });
    if (res?.ok) {
      const isTest = !!res.data?.testMode;
      if (isTest) log(`🧪 [Raid] Test Mode: would raid → ${channelLogin}`);
      else log(`🚀 [Raid] Raid request sent to → ${channelLogin}`, res.data);
      btn.style.backgroundColor = "#2ecc71";
    } else {
      err("[Raid] Failed:", res?.error);
      btn.style.backgroundColor = "#e74c3c";
    }
    setTimeout(() => setEnabled(true), 1200);
  });

  let liveCheckTimer = null;
  let destroyed = false;

  async function pollLiveOnce() {
    if (destroyed) return;
    const res = await sendMessageSafe({ action: "checkLive" });
    let enable = false;
    if (res?.ok) {
      const { apiLive, live: effectiveLive, testMode, error } = res;
      if (error) {
        warn(`[LiveCheck] API call failed: ${error} — Effective: ${effectiveLive ? "LIVE" : "OFFLINE"}${testMode ? " (Test Mode override if LIVE)" : ""}`);
      } else if (apiLive === true && effectiveLive === true) {
        log("✅ [LiveCheck] API says: LIVE → Effective: LIVE");
      } else if (apiLive === false && effectiveLive === true && testMode) {
        log("⚡ [LiveCheck] API says: OFFLINE → Effective: LIVE (Test Mode override)");
      } else if (apiLive === false && effectiveLive === false) {
        log("❌ [LiveCheck] API says: OFFLINE → Effective: OFFLINE");
      }
      enable = !!effectiveLive;
    } else {
      warn("[LiveCheck] No response from background (sleeping SW or navigation) — keeping previous state.");
    }
    setEnabled(enable);
  }

  function startPolling() {
    stopPolling();
    const tick = async () => {
      await pollLiveOnce();
      if (!destroyed) liveCheckTimer = setTimeout(tick, 30_000);
    };
    tick();
  }
  function stopPolling() { if (liveCheckTimer) { clearTimeout(liveCheckTimer); liveCheckTimer = null; } }
  function destroy() { destroyed = true; stopPolling(); btn.remove(); }

  btn.__raid_setEnabled = setEnabled;
  btn.__raid_destroy = destroy;
  btn.__raid_startPolling = startPolling;
  return btn;
}

function attachRaidButton() {
  const chatBtns = Array.from(document.querySelectorAll("button"))
    .filter(b => (b.textContent || "").trim() === "Chat" && b.offsetParent !== null);
  chatBtns.forEach(chatBtn => {
    if (chatBtn.nextSibling && chatBtn.nextSibling.dataset?.raidButton === "1") return;
    const btn = createRaidButton();
    chatBtn.insertAdjacentElement("afterend", btn);
    btn.__raid_startPolling();
  });
}

let lastHref = location.href;
function handleRouteMaybeChanged() {
  if (location.href !== lastHref) {
    lastHref = location.href;
    document.querySelectorAll('button[data-raid-button="1"]').forEach(b => b.__raid_destroy?.());
    attachRaidButton();
  }
}
const mo = new MutationObserver(() => { attachRaidButton(); handleRouteMaybeChanged(); });
mo.observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener("visibilitychange", () => {
  const hidden = document.visibilityState !== "visible";
  document.querySelectorAll('button[data-raid-button="1"]').forEach(b => hidden ? b.__raid_destroy?.() : attachRaidButton());
});
window.addEventListener("beforeunload", () => {
  document.querySelectorAll('button[data-raid-button="1"]').forEach(b => b.__raid_destroy?.());
});
attachRaidButton();
