// ───────────────────────────────────────────────────────────────────────────────
// background.js — RaidPilot (MV3) • All logs gated by verboseLogs
// ───────────────────────────────────────────────────────────────────────────────
const TWITCH_AUTH_URL = "https://id.twitch.tv/oauth2/token";
const TWITCH_API      = "https://api.twitch.tv/helix";

let tokenCache = { accessToken: null, expiresAt: 0 };

// Verbose logs (shared)
let verboseLogs = false;
chrome.storage.local.get("verboseLogs", ({ verboseLogs: v }) => { verboseLogs = !!v; });
chrome.storage.onChanged.addListener((changes) => {
  if (Object.prototype.hasOwnProperty.call(changes, "verboseLogs")) {
    verboseLogs = !!changes.verboseLogs.newValue;
  }
});
const NS   = "[RaidPilot:BG]";
const log  = (...args) => { if (verboseLogs) console.log(NS, ...args); };
const warn = (...args) => { if (verboseLogs) console.warn(NS, ...args); };
const err  = (...args) => { if (verboseLogs) console.error(NS, ...args); };

// Storage helpers
function getSettings(keys = ["clientId", "clientSecret", "refreshToken", "testMode", "selfUser"]) {
  return chrome.storage.local.get(keys);
}
function saveToStorage(obj) {
  return chrome.storage.local.set(obj);
}

// Fetch helper
async function fetchJSON(url, options = {}) {
  const res  = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.message || data?.error || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

// OAuth: get/refresh token
async function getAccessToken() {
  const now = Date.now();
  if (tokenCache.accessToken && tokenCache.expiresAt - now > 30_000) {
    return tokenCache.accessToken;
  }
  const { clientId, clientSecret, refreshToken } = await getSettings(["clientId","clientSecret","refreshToken"]);
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Missing Client ID / Client Secret / Refresh Token in settings.");
  }
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret
  });
  const data = await fetchJSON(TWITCH_AUTH_URL, { method: "POST", body });
  if (!data.access_token) throw new Error("Failed to obtain access_token from Twitch.");
  const ttlMs = (data.expires_in || 3600) * 1000;
  tokenCache = { accessToken: data.access_token, expiresAt: Date.now() + ttlMs };
  await saveToStorage({ accessToken: data.access_token, accessTokenExpiresAt: tokenCache.expiresAt });
  log("🔐 Access token refreshed; expiresAt:", new Date(tokenCache.expiresAt).toISOString());
  return data.access_token;
}

// Twitch API helpers
async function getSelfUser(token, clientId) {
  const data = await fetchJSON(`${TWITCH_API}/users`, {
    headers: { "Authorization": `Bearer ${token}`, "Client-Id": clientId }
  });
  const user = data?.data?.[0];
  if (!user) throw new Error("Unable to fetch self user.");
  await saveToStorage({ selfUser: user });
  log("👤 Cached self user:", user.login, `(${user.id})`);
  return user;
}

async function getUserByLogin(token, clientId, login) {
  const data = await fetchJSON(`${TWITCH_API}/users?login=${encodeURIComponent(login)}`, {
    headers: { "Authorization": `Bearer ${token}`, "Client-Id": clientId }
  });
  const user = data?.data?.[0];
  if (!user) throw new Error(`User not found: ${login}`);
  log("🎯 Target user:", user.login, `(${user.id})`);
  return user;
}

async function isUserLiveRaw(token, clientId, userId) {
  const data = await fetchJSON(`${TWITCH_API}/streams?user_id=${encodeURIComponent(userId)}`, {
    headers: { "Authorization": `Bearer ${token}`, "Client-Id": clientId }
  });
  return Array.isArray(data.data) && data.data.length > 0;
}

// Perform raid with modern params and defensive fallback
async function performRaid(token, clientId, fromId, toId) {
  const modernUrl = `${TWITCH_API}/raids?from_broadcaster_id=${encodeURIComponent(fromId)}&to_broadcaster_id=${encodeURIComponent(toId)}`;
  let res = await fetch(modernUrl, { method: "POST", headers: { "Authorization": `Bearer ${token}`, "Client-Id": clientId }});
  let data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  const msg = (data?.message || "").toLowerCase();
  if (res.status === 400 && (msg.includes("missing required parameter") || msg.includes("from_") || msg.includes("to_"))) {
    const legacyUrl = `${TWITCH_API}/raids?from_id=${encodeURIComponent(fromId)}&to_id=${encodeURIComponent(toId)}`;
    res  = await fetch(legacyUrl, { method: "POST", headers: { "Authorization": `Bearer ${token}`, "Client-Id": clientId }});
    data = await res.json().catch(() => ({}));
    if (res.ok) return data;
  }
  const reason = data?.message || data?.error || `HTTP ${res.status}`;
  throw new Error(`Raid failed: ${reason}`);
}

// Validate token and scopes
async function validateToken(token) {
  const res = await fetch("https://id.twitch.tv/oauth2/validate", { headers: { "Authorization": `OAuth ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data; // { client_id, login, user_id, expires_in, scopes: [...] }
}

// Cancel raid
async function cancelRaid(token, clientId, broadcasterId) {
  const url = `${TWITCH_API}/raids?broadcaster_id=${encodeURIComponent(broadcasterId)}`;
  const res = await fetch(url, { method: "DELETE", headers: { "Authorization": `Bearer ${token}`, "Client-Id": clientId }});
  if (res.ok) return true;
  const txt = await res.text().catch(() => "");
  throw new Error(txt || `HTTP ${res.status}`);
}

// --- Badge dot helpers ---
const USE_TRANSPARENT_BADGE_BG = true;
function hexToRgb(hex) {
  const h = hex.replace('#','');
  const n = parseInt(h.length === 3 ? h.split('').map(c=>c+c).join('') : h, 16);
  return [ (n>>16)&255, (n>>8)&255, n&255 ];
}
function setBadgeDot(colorHex) {
  const [r,g,b] = hexToRgb(colorHex);
  chrome.action.setBadgeText({ text: "●" });
  if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: colorHex });
  const bg = USE_TRANSPARENT_BADGE_BG ? [0,0,0,0] : [17,24,39,255];
  chrome.action.setBadgeBackgroundColor({ color: bg });
}
function clearBadge() { chrome.action.setBadgeText({ text: "" }); }

async function updateBadgeOnce() {
  try {
    const { clientId, selfUser, testMode } = await getSettings(["clientId","selfUser","testMode"]);
    const PURPLE = "#a78bfa"; // TEST
    const GREEN  = "#22c55e"; // LIVE
    const GRAY   = "#9ca3af"; // OFFLINE
    if (testMode) { setBadgeDot(PURPLE); return; }
    if (!clientId) { setBadgeDot(GRAY); return; }
    const token = await getAccessToken();
    const me = selfUser || await getSelfUser(token, clientId);
    let apiLive = false;
    try { apiLive = await isUserLiveRaw(token, clientId, me.id); }
    catch { setBadgeDot(GRAY); return; }
    setBadgeDot(apiLive ? GREEN : GRAY);
  } catch { clearBadge(); }
}

// Alarm/badge wiring
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create("raidpilot-badge", { periodInMinutes: 0.5 });
  updateBadgeOnce();
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create("raidpilot-badge", { periodInMinutes: 0.5 });
  updateBadgeOnce();
});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "raidpilot-badge") updateBadgeOnce(); });
chrome.storage.onChanged.addListener((c) => {
  if (c.testMode || c.clientId || c.refreshToken || c.selfUser || c.accessToken) updateBadgeOnce();
});

// Commands
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd === "toggle-test-mode") {
    const { testMode } = await chrome.storage.local.get("testMode");
    await chrome.storage.local.set({ testMode: !testMode });
    updateBadgeOnce();
  }
  if (cmd === "refresh-status") { updateBadgeOnce(); }
});

// Message router
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg && msg.action === "badgeUpdate") {
        await updateBadgeOnce();
        return void sendResponse({ ok: true });
      }

      const { clientId, selfUser, testMode } = await getSettings(["clientId","selfUser","testMode"]);
      if (msg.action !== "badgeUpdate" && !clientId) throw new Error("Missing Client ID in settings.");
      const token = await getAccessToken();

      if (msg.action === "getSelf") {
        const me = selfUser || await getSelfUser(token, clientId);
        return void sendResponse({ ok: true, user: me });
      }

      if (msg.action === "checkLive") {
        const me = selfUser || await getSelfUser(token, clientId);
        let apiLive = null;
        try { apiLive = await isUserLiveRaw(token, clientId, me.id); }
        catch (e) { warn("❌ [LiveCheck] Streams API failed:", e.message); }
        const effectiveLive = testMode ? true : !!apiLive;
        return void sendResponse({ ok: true, apiLive, live: effectiveLive, testMode });
      }

      if (msg.action === "raid") {
        const { targetLogin } = msg;
        if (!targetLogin) throw new Error("No target channel login provided.");
        const me     = selfUser || await getSelfUser(token, clientId);
        const target = await getUserByLogin(token, clientId, targetLogin);
        if (String(me.id) === String(target.id)) throw new Error("You cannot raid your own channel.");
        if (testMode) {
          log(`🧪 Test Mode: would raid FROM ${me.display_name} (${me.id}) TO ${target.display_name} (${target.id})`);
          return void sendResponse({ ok: true, data: { testMode: true, simulated: true, from_broadcaster_id: me.id, to_broadcaster_id: target.id } });
        }
        const data = await performRaid(token, clientId, me.id, target.id);
        log("🚀 Raid API success");
        return void sendResponse({ ok: true, data: { ...data, testMode: false } });
      }

      if (msg.action === "validateAuth") {
        const info = await validateToken(token);
        const scopes = info?.scopes || [];
        const hasRaidScope = scopes.includes("channel:manage:raids");
        return void sendResponse({ ok: true, data: { ...info, hasRaidScope } });
      }

      if (msg.action === "cancelRaid") {
        const me = selfUser || await getSelfUser(token, clientId);
        if (testMode) {
          log("🧪 Test Mode: would cancel pending raid for", me.login);
          return void sendResponse({ ok: true, testMode: true });
        }
        try { await cancelRaid(token, clientId, me.id); log("🛑 Raid cancel success"); return void sendResponse({ ok: true, testMode: false }); }
        catch (e) { err("Raid cancel error:", e.message); return void sendResponse({ ok: false, error: e.message }); }
      }

      warn("Unknown action:", msg.action);
      return void sendResponse({ ok: false, error: `Unknown action: ${msg.action}` });
    } catch (e) {
      err("Background error:", e.message);
      return void sendResponse({ ok: false, error: e.message });
    }
  })();
  return true;
});
