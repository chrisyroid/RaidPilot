(async () => {
  const $ = (id) => document.getElementById(id);
  const youEl = $("you");
  const livePill = $("livePill");
  const testPill = $("testPill");
  const stateDot = $("stateDot");

  const refreshBtn = $("refreshBtn");
  const toggleTest = $("toggleTest");
  const toggleLogs = $("toggleLogs");
  const cancelRaid = $("cancelRaidBtn");
  const openOpts = $("openOptions");

  function setPill(el, state, label) {
    el.classList.remove("ok","off","test");
    el.classList.add(state);
    el.textContent = label;
  }

  function setDot(color) { stateDot.style.color = color; }
  const COLORS = { green:"#22c55e", purple:"#a78bfa", gray:"#9ca3af" };

  async function fetchStatus() {
    const res = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: "checkLive" }, (payload) => resolve(payload || { ok:false }));
    });
    const { testMode, selfUser, verboseLogs } = await chrome.storage.local.get(["testMode","selfUser","verboseLogs"]);
    youEl.textContent = selfUser?.login ? `${selfUser.login} (${selfUser.id})` : "—";

    // Test pill
    setPill(testPill, testMode ? "test" : "off", testMode ? "TEST" : "OFF");
    // Live pill
    if (res?.ok && res.live) setPill(livePill, "ok", testMode ? "LIVE (TEST)" : "LIVE");
    else setPill(livePill, "off", "OFFLINE");
    // Dot (color-only)
    if (testMode) setDot(COLORS.purple);
    else if (res?.ok && res.live) setDot(COLORS.green);
    else setDot(COLORS.gray);

    // Toggle button labels
    toggleTest.textContent = `Test Mode: ${testMode ? "ON" : "OFF"}`;
    toggleLogs.textContent  = `Logs: ${verboseLogs ? "ON" : "OFF"}`;
  }

  async function setToggleStates() {
    const { testMode, verboseLogs } = await chrome.storage.local.get(["testMode","verboseLogs"]);
    toggleTest.textContent = `Test Mode: ${testMode ? "ON" : "OFF"}`;
    toggleLogs.textContent = `Logs: ${verboseLogs ? "ON" : "OFF"}`;
  }

  refreshBtn.addEventListener("click", async () => {
    await fetchStatus();
    chrome.runtime.sendMessage({ action: "badgeUpdate" }, () => chrome.runtime.lastError);
  });

  toggleTest.addEventListener("click", async () => {
    const { testMode } = await chrome.storage.local.get("testMode");
    await chrome.storage.local.set({ testMode: !testMode });
    await fetchStatus();
    await setToggleStates();
    chrome.runtime.sendMessage({ action: "badgeUpdate" }, () => chrome.runtime.lastError);
  });

  toggleLogs.addEventListener("click", async () => {
    const { verboseLogs } = await chrome.storage.local.get("verboseLogs");
    await chrome.storage.local.set({ verboseLogs: !verboseLogs });
    await setToggleStates();
  });

  cancelRaid.addEventListener("click", async () => {
    await new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: "cancelRaid" }, () => resolve());
    });
    await fetchStatus();
    chrome.runtime.sendMessage({ action: "badgeUpdate" }, () => chrome.runtime.lastError);
  });

  openOpts.addEventListener("click", () => {
    if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
    else window.open(chrome.runtime.getURL("options.html"), "_blank");
  });

  await setToggleStates();
  await fetchStatus();
})();
