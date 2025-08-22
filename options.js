const $ = (id) => document.getElementById(id);

/* ————— UI helpers ————— */
function setPill(el, state, label) {
  el.classList.remove("ok","off","test");
  el.classList.add(state);
  el.textContent = label;
}
function toast(message, type = "ok", timeout = 3000) {
  const stack = $("toastStack");
  const t = document.createElement("div");
  t.className = `toast ${type}`;
  t.innerHTML = `<span class="dot">●</span><div class="msg">${message}</div><button class="close" aria-label="Dismiss">×</button>`;
  stack.appendChild(t);
  const close = () => { t.style.animation = "toast-out .15s ease forwards"; setTimeout(() => t.remove(), 150); };
  t.querySelector(".close").addEventListener("click", close);
  const timer = setTimeout(close, timeout);
  t.addEventListener("mouseenter", () => clearTimeout(timer));
}

let lastActiveEl = null;
function focusTrap(container) {
  const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
  const nodes = Array.from(container.querySelectorAll(FOCUSABLE)).filter(el => !el.hasAttribute('disabled'));
  const first = nodes[0], last = nodes[nodes.length - 1];
  function loop(e) {
    if (e.key !== 'Tab') return;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  container.addEventListener('keydown', loop);
  return () => container.removeEventListener('keydown', loop);
}
function showModal(fromName, toName, onProceed) {
  const overlay = $("confirmOverlay");
  $("modalFrom").textContent = fromName || "your channel";
  $("modalTo").textContent = toName || "target";
  overlay.classList.add("show");
  overlay.setAttribute("aria-hidden", "false");
  lastActiveEl = document.activeElement;
  const untrap = focusTrap(overlay);
  $("confirmCancel").focus();
  const onEsc = (e) => { if (e.key === "Escape") hide(); };
  const clickAway = (e) => { if (e.target === overlay) hide(); };
  function hide() {
    overlay.classList.remove("show");
    overlay.setAttribute("aria-hidden", "true");
    document.removeEventListener("keydown", onEsc);
    overlay.removeEventListener("click", clickAway);
    $("confirmProceed").replaceWith($("confirmProceed").cloneNode(true));
    untrap();
    if (lastActiveEl) lastActiveEl.focus();
  }
  document.addEventListener("keydown", onEsc);
  overlay.addEventListener("click", clickAway);
  $("confirmCancel").onclick = hide;
  $("confirmProceed").onclick = async () => { hide(); try { await onProceed(); } catch (e) { toast(`Error: ${e?.message || e}`, "err"); } };
}

/* ————— Settings + status ————— */
function updateRaidWarn(testMode) {
  const el = $("raidWarn");
  if (!el) return;
  if (testMode) {
    el.classList.remove("warn"); el.classList.add("ok");
    el.textContent = "Test Mode is ON — clicking “Raid Test” will NOT send a real raid.";
  } else {
    el.classList.remove("ok"); el.classList.add("warn");
    el.textContent = "Test Mode is OFF — clicking “Raid Test” will send a REAL raid.";
  }
}
async function loadSettings() {
  const { clientId, clientSecret, refreshToken, testMode, verboseLogs } = await chrome.storage.local.get();
  if (clientId)      $("clientId").value = clientId;
  if (clientSecret)  $("clientSecret").value = clientSecret;
  if (refreshToken)  $("refreshToken").value = refreshToken;
  $("testMode").checked = !!testMode;
  $("verboseLogs").checked = !!verboseLogs;
  updateRaidWarn(!!testMode);
}
async function saveSettings() {
  const clientId     = $("clientId").value.trim();
  const clientSecret = $("clientSecret").value.trim();
  const refreshToken = $("refreshToken").value.trim();
  const testMode     = $("testMode").checked;
  const verboseLogs  = $("verboseLogs").checked;
  await chrome.storage.local.set({ clientId, clientSecret, refreshToken, testMode, verboseLogs });
  $("saveState").textContent = "Saved ✔";
  toast("Settings saved", "ok", 1800);
  setTimeout(()=> $("saveState").textContent="", 1200);
  updateRaidWarn(testMode);
}
async function refreshStatus() {
  const res = await new Promise((resolve) => { chrome.runtime.sendMessage({ action: "checkLive" }, (p) => resolve(p || { ok:false })); });
  const { selfUser, testMode } = await chrome.storage.local.get(["selfUser","testMode"]);
  $("you").textContent = selfUser?.login ? `${selfUser.login} (${selfUser.id})` : "—";
  setPill($("testPill"), testMode ? "test" : "off", testMode ? "ON" : "OFF");
  setPill($("livePill"), (res?.ok && res.live) ? "ok" : "off", (res?.ok && res.live) ? (testMode ? "LIVE (TEST)" : "LIVE") : "OFFLINE");
}
async function doRaid(login) {
  const res = await new Promise((resolve) => { chrome.runtime.sendMessage({ action: "raid", targetLogin: login }, (p) => resolve(p || { ok:false })); });
  if (res?.ok) {
    const isTest = !!res.data?.testMode;
    toast(isTest ? `Test OK → would raid ${login}` : `OK → raid sent to ${login}`, isTest ? "ok" : "warn");
  } else { toast(`Raid error: ${res?.error || "unknown"}`, "err"); }
  chrome.runtime.sendMessage({ action: "badgeUpdate" }, () => chrome.runtime.lastError);
}

/* ————— Debug info (non-sensitive) ————— */
function mask(val, keepLeft = 4, keepRight = 2) {
  if (!val) return "";
  if (val.length <= keepLeft + keepRight) return val.replace(/.(?=..)/g, "•");
  const left  = val.slice(0, keepLeft);
  const right = val.slice(-keepRight);
  return `${left}${"•".repeat(Math.max(3, val.length - (keepLeft + keepRight)))}${right}`;
}
async function buildDebugInfo() {
  const mf = chrome.runtime.getManifest?.() || {};
  const ua = navigator.userAgent;
  const { clientId, clientSecret, refreshToken, testMode, verboseLogs, selfUser, accessTokenExpiresAt } = await chrome.storage.local.get([
    "clientId","clientSecret","refreshToken","testMode","verboseLogs","selfUser","accessTokenExpiresAt"
  ]);
  const livePayload = await new Promise((resolve) => { chrome.runtime.sendMessage({ action: "checkLive" }, (p) => resolve(p || { ok:false })); });
  return {
    app: { name: mf.name || "RaidPilot", version: mf.version || "unknown" },
    env: { userAgent: ua, platform: navigator.platform || "unknown", time: new Date().toISOString() },
    settings: {
      clientIdMasked: clientId ? mask(clientId) : "",
      hasClientSecret: !!clientSecret,
      hasRefreshToken: !!refreshToken,
      testMode: !!testMode, verboseLogs: !!verboseLogs
    },
    auth: { accessTokenExpiresAt: accessTokenExpiresAt ? new Date(accessTokenExpiresAt).toISOString() : null },
    user: selfUser ? { id: selfUser.id, login: selfUser.login, display_name: selfUser.display_name } : null,
    status: {
      checkLiveOk: !!livePayload.ok,
      apiLive: livePayload.ok ? livePayload.apiLive : null,
      effectiveLive: livePayload.ok ? livePayload.live : null,
      testModeOverride: livePayload.ok ? !!livePayload.testMode : null
    }
  };
}
async function copyDebugInfo() {
  try {
    const info = await buildDebugInfo();
    const text = JSON.stringify(info, null, 2);
    await navigator.clipboard.writeText(text);
    $("copyState").textContent = "Copied ✔";
    toast("Debug info copied to clipboard", "ok", 1800);
    setTimeout(() => { $("copyState").textContent = ""; }, 1200);
  } catch (e) {
    try {
      const info = await buildDebugInfo();
      const text = JSON.stringify(info, null, 2);
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
      $("copyState").textContent = "Copied ✔";
      toast("Debug info copied (fallback)", "ok", 1800);
      setTimeout(() => { $("copyState").textContent = ""; }, 1200);
    } catch (err) { toast(`Copy failed: ${err?.message || err}`, "err"); }
  }
}

/* ————— Event wiring ————— */
document.addEventListener("DOMContentLoaded", async () => {
  await loadSettings();
  await refreshStatus();
  $("save").addEventListener("click", saveSettings);
  $("refresh").addEventListener("click", async () => { await refreshStatus(); toast("Status refreshed", "ok", 1200); });
  $("raidTest").addEventListener("click", async () => {
    const login = $("raidTarget").value.trim();
    if (!login) return toast("Enter a target login", "warn");
    const { testMode, selfUser } = await chrome.storage.local.get(["testMode","selfUser"]);
    if (testMode) { await doRaid(login); }
    else {
      const fromName = selfUser?.login || "your channel";
      showModal(fromName, login, async () => { await doRaid(login); });
    }
  });
  $("copyDebug").addEventListener("click", copyDebugInfo);
  $("validateAuth").addEventListener("click", async () => {
    $("validateState").textContent = "Validating…";
    const res = await new Promise((resolve) => { chrome.runtime.sendMessage({ action: "validateAuth" }, (p) => resolve(p || { ok:false })); });
    if (!res.ok) { $("validateState").textContent = ""; toast(`Validation failed: ${res.error || "unknown"}`, "err"); return; }
    const { data } = res;
    const exp = data?.expires_in ? `expires in ~${Math.round(data.expires_in/60)}m` : "expiry unknown";
    $("validateState").textContent = `OK (${exp})`;
    if (!data.hasRaidScope) toast("Scope missing: channel:manage:raids", "warn"); else toast("All required scopes present", "ok");
  });
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.testMode) { updateRaidWarn(!!changes.testMode.newValue); refreshStatus(); }
    if (changes.selfUser) refreshStatus();
  });
});
