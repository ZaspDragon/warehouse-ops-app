const $ = (id) => document.getElementById(id);

// Intl formatter construction is expensive on mobile, especially over thousands of history lines.
const PUTAWAY_ET_DATE_FORMAT = new Intl.DateTimeFormat("en-CA", {timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
const PUTAWAY_ET_TIME_FORMAT = new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",second:"2-digit"});
const PUTAWAY_ET_SHORT_TIME_FORMAT = new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York",hour:"numeric",minute:"2-digit"});
const PUTAWAY_ET_BATCH_FORMAT = new Intl.DateTimeFormat("en-US", {month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/New_York"});

const DEMO_STORAGE_KEY = "warehouseOpsDemoStateV1";
const TIMER_STORAGE_KEY = "warehouseOpsReceivingTimerV1";
const SETTINGS_STORAGE_KEY = "warehouseOpsSettingsV1";
const TERMS_STORAGE_KEY = "warehouseOpsTermsAcceptanceV1";
const PUTAWAY_DRAFT_KEY = "warehouseos_putaway_draft_v1";
const PUTAWAY_AUTOSAVE_DELAY_MS = 400;
const TERMS_VERSION = "warehouseos-legal-2026-v1";
const CYCLE_TIMER_KEY = "warehouseOps_cycleCountTimers_v1";
const CYCLE_AUDIT_KEY = "warehouseOps_cycleCountAudit_v1";
const CYCLE_PRODUCTION_KEY = "warehouseOps_cycleCountProduction_v1";
const COUNT_CREATION_KEY = "warehouseOps_countCreationLog_v1";
const VARIANCE_RESEARCH_KEY = "warehouseOps_varianceResearchLog_v1";
const HOLD_BATCH_KEY = "warehouseOps_holdBatchLog_v1";
const HIGH_RISK_KEY = "warehouseOps_highRiskInventory_v1";
const ROOT_CAUSE_KEY = "warehouseOps_rootCauseLog_v1";
const DATA_BACKUP_META_KEY = "warehouseOps_dataBackups_v1";
const DEMO_PRODUCTION_CLEANUP_KEY = "warehouseOps_demoProductionCleanup_v1";
const ROLE_OWNER_EMAIL = "brandon.evanshine@chadwellsupply.com";
const DAILY_COUNT_GOAL = 200;
const DEMO_PRODUCTION_USER_EMAILS = new Set(["ilevanshine@gmail.com", "putawaysreceiving@gmail.com"]);
const DEMO_USER = {
  uid: "demo-user",
  email: "demo@warehouse-ops-app.local"
};

const state = {
  user: null,
  isDemoMode: false,
  employees: [],
  putawayLogs: [],
  cycleSessions: [],
  pickingSessions: [],
  activityLogs: [],
  itemHistoryRows: [],
  putawayDailyGroups: [],
  editingPutawayDaily: null,
  putawayLogFilters: { employee: "", start: "", end: "" },
  leaderboard: { activeView: "putaway", rows: [], recordCount: 0 },
  timer: readJson(TIMER_STORAGE_KEY, { status: "idle", elapsedMinutes: 0 }),
  settings: readJson(SETTINGS_STORAGE_KEY, { operatorName: "", operatorRole: "worker" }),
  cycleTimers: readArrayJson(CYCLE_TIMER_KEY),
  cycleProduction: readArrayJson(CYCLE_PRODUCTION_KEY),
  countCreationLog: readArrayJson(COUNT_CREATION_KEY),
  varianceResearchLog: readArrayJson(VARIANCE_RESEARCH_KEY),
  holdBatchLog: readArrayJson(HOLD_BATCH_KEY),
  highRiskInventory: readArrayJson(HIGH_RISK_KEY),
  rootCauseLog: readArrayJson(ROOT_CAUSE_KEY),
  cycleAuditLog: readArrayJson(CYCLE_AUDIT_KEY),
  editingHistory: null,
  putawayAutosaveTimer: null
};

let pendingLegalConsent = false;
let storageBackupCreatedThisSession = false;
let putawaySubmissionInProgress = false;

const COLLECTIONS = {
  employees: "employees",
  putaway: "putAwayLogs",
  cycle: "cycleCountSessions",
  picking: "orderPickingSessions",
  activity: "activityLogs"
};

function readJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn("Local storage write failed:", err);
  }
}

function readArrayJson(key) {
  const value = readJson(key, []);
  return Array.isArray(value) ? value : [];
}

document.addEventListener("DOMContentLoaded", () => {
  setTodayDefaults();
  buildAllTables();
  initializeDataProtection();
  initializeCycleProductionData();
  initializePutawayDraft();
  if ($("putDate")) $("putDate").value = todayValue();
  if ($("putSheetNumber")) $("putSheetNumber").value = "1";
  wireEvents();
  syncLeaderboardDateControls();
  syncSettingsUi();
  renderReceivingTimer();
  renderCyclePacketTimer();
  renderCycleProductionDashboard();
  window.setInterval(renderReceivingTimer, 1000);
  window.setInterval(renderCyclePacketTimer, 1000);
  watchAuth();
  if (new URLSearchParams(window.location.search).get("demo") === "1") {
    enterDemoMode({ silent: true });
  }
});

function setTodayDefaults() {
  const today = todayValue();

  ["putDate", "cycleDate", "pickDate", "cycleTimerDate", "creationDate", "varianceDate", "holdDate", "riskDate", "putawayLogStartFilter", "putawayLogEndFilter"].forEach((id) => {
    if ($(id)) $(id).value = today;
  });
}

function todayValue() {
  return localDateKey(new Date());
}

function localDateKey(value) {
  if (!value) return "";

  if (typeof value === "object" && typeof value.toDate === "function") {
    return localDateKey(value.toDate());
  }

  if (typeof value === "object" && Number.isFinite(value.seconds)) {
    return localDateKey(new Date(value.seconds * 1000));
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const parts = Object.fromEntries(PUTAWAY_ET_DATE_FORMAT.formatToParts(value).map(p => [p.type,p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  const text = String(value).trim();
  if (!text) return "";

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? "" : localDateKey(parsed);
}

function initializePutawayDraft() {
  restorePutawayDraft();
  updatePutawayStats();
}

function putawayDraftRows() {
  return [...document.querySelectorAll("#putawayBody tr")];
}

function collectPutawayDraft() {
  return {
    worker: $("putWorker")?.value.trim() || "",
    putawayNumber: "1",
    date: $("putDate")?.value || "",
    status: $("putStatus")?.value || "Completed",
    updatedAt: new Date().toISOString(),
    lines: putawayDraftRows().map((row, idx) => ({
      line: idx + 1,
      item: rowValue(row, ".put-item"),
      qty: rowValue(row, ".put-qty"),
      location: rowValue(row, ".put-location"),
      notes: rowValue(row, ".put-notes")
    }))
  };
}

function hasPutawayDraftData(draft = collectPutawayDraft()) {
  const hasLines = (draft.lines || []).some((line) =>
    [line.item, line.qty, line.location, line.notes].some((value) => String(value || "").trim())
  );

  return Boolean(
    (draft.worker || "").trim() ||
      ((draft.putawayNumber || "").trim() && (draft.putawayNumber || "").trim() !== "1") ||
      hasLines ||
      (draft.status && draft.status !== "Completed")
  );
}

function isPutawayDraftField(target) {
  if (!target?.closest) return false;

  if (["putWorker", "putDate", "putSheetNumber", "putStatus"].includes(target.id)) return true;
  return Boolean(target.closest("#putawayBody"));
}

function debouncedSavePutawayDraft() {
  window.clearTimeout(state.putawayAutosaveTimer);
  state.putawayAutosaveTimer = window.setTimeout(() => {
    state.putawayAutosaveTimer = null;
    savePutawayDraft({ statusMessage: "Auto-saved just now" });
  }, PUTAWAY_AUTOSAVE_DELAY_MS);
}

function flushPutawayDraftSave(options = {}) {
  window.clearTimeout(state.putawayAutosaveTimer);
  state.putawayAutosaveTimer = null;
  savePutawayDraft(options);
}

function savePutawayDraft(options = {}) {
  const { statusMessage = "Auto-saved just now" } = options;
  const draft = collectPutawayDraft();

  try {
    window.localStorage.setItem(PUTAWAY_DRAFT_KEY, JSON.stringify(draft));
    setPutawayAutosaveStatus(statusMessage);
    return true;
  } catch (err) {
    console.error("Put Away draft save failed:", err);
    setPutawayAutosaveStatus("Auto-save failed");
    return false;
  }
}

function restorePutawayDraft() {
  if (!putawayDraftRows().length || hasPutawayDraftData()) {
    return false;
  }

  let draft = null;

  try {
    const raw = window.localStorage.getItem(PUTAWAY_DRAFT_KEY);
    draft = raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.error("Put Away draft restore failed:", err);
    setPutawayAutosaveStatus("Auto-save failed");
    return false;
  }

  if (!draft || !hasPutawayDraftData(draft)) {
    setPutawayAutosaveStatus("All changes saved");
    return false;
  }

  if ($("putWorker")) $("putWorker").value = draft.worker || "";
  if ($("putSheetNumber")) $("putSheetNumber").value = "1";
  if ($("putDate")) $("putDate").value = draft.date || todayValue();
  if ($("putStatus")) $("putStatus").value = draft.status || "Completed";

  putawayDraftRows().forEach((row, idx) => {
    const line = draft.lines?.[idx] || {};
    setRowValue(row, ".put-item", line.item || "");
    setRowValue(row, ".put-qty", line.qty || "");
    setRowValue(row, ".put-location", line.location || "");
    setRowValue(row, ".put-notes", line.notes || "");
  });

  updatePutawayStats();
  setPutawayAutosaveStatus("Draft restored");
  return true;
}

function clearPutawayDraft(options = {}) {
  const { keepStatus = false } = options;

  window.clearTimeout(state.putawayAutosaveTimer);
  state.putawayAutosaveTimer = null;

  try {
    window.localStorage.removeItem(PUTAWAY_DRAFT_KEY);
  } catch (err) {
    console.error("Put Away draft clear failed:", err);
  }

  if (!keepStatus) {
    setPutawayAutosaveStatus("All changes saved");
  }
}

function setPutawayAutosaveStatus(message) {
  const el = $("putawayAutosaveStatus");
  if (!el) return;

  el.textContent = message;
  el.dataset.state = /failed/i.test(message)
    ? "error"
    : /restored/i.test(message)
      ? "info"
      : "saved";
}

function wireEvents() {
  $("loginBtn")?.addEventListener("click", login);
  $("demoLoginBtn")?.addEventListener("click", () => {
    if (!hasLoginConsent()) {
      setLoginMessage("You must agree to the Terms of Use and Privacy Policy.");
      return;
    }

    enterDemoMode({ consentGiven: true });
  });
  $("resetPasswordBtn")?.addEventListener("click", resetPassword);
  $("logoutBtn")?.addEventListener("click", logoutCurrentUser);
  $("resetDemoBtn")?.addEventListener("click", () => resetDemoData());

  $("loadCycleFileBtn")?.addEventListener("click", loadCycleCountFile);
  $("exportCurrentCycleBtn")?.addEventListener("click", exportCurrentCycle);
  $("startCyclePacketBtn")?.addEventListener("click", startCyclePacket);
  $("finishCyclePacketBtn")?.addEventListener("click", finishCyclePacket);
  $("addCycleDelayBtn")?.addEventListener("click", addCycleDelayNote);
  $("resetCyclePacketBtn")?.addEventListener("click", resetCyclePacketBySupervisor);
  $("voidCyclePacketBtn")?.addEventListener("click", voidCyclePacketBySupervisor);
  $("applyProductionFiltersBtn")?.addEventListener("click", renderCycleProductionDashboard);
  $("clearProductionFiltersBtn")?.addEventListener("click", clearProductionFilters);
  $("saveCreationLogBtn")?.addEventListener("click", saveCountCreationLog);
  $("saveVarianceLogBtn")?.addEventListener("click", saveVarianceResearchLog);
  $("saveHoldBatchBtn")?.addEventListener("click", saveHoldBatchLog);
  $("saveHighRiskBtn")?.addEventListener("click", saveHighRiskInventory);
  $("rollbackCycleProductionBtn")?.addEventListener("click", rollbackLatestWarehouseOpsBackup);
  $("loadPickFileBtn")?.addEventListener("click", loadPickTicketFile);
  $("exportCurrentPickingBtn")?.addEventListener("click", exportCurrentPicking);

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("addEmployeeBtn")?.addEventListener("click", addEmployee);

  $("savePutawayBtn")?.addEventListener("click", savePutaway);
  $("clearPutawayBtn")?.addEventListener("click", confirmClearPutawayForm);

  $("saveCycleBtn")?.addEventListener("click", saveCycle);
  $("clearCycleBtn")?.addEventListener("click", () => clearRows("cycleBody"));

  $("savePickingBtn")?.addEventListener("click", savePicking);
  $("clearPickingBtn")?.addEventListener("click", () => clearRows("pickingBody"));

  $("refreshHistoryBtn")?.addEventListener("click", loadHistory);
  $("exportHistoryBtn")?.addEventListener("click", () => exportCsv("history"));
  $("searchItemHistoryBtn")?.addEventListener("click", renderItemHistory);
  $("exportItemHistoryBtn")?.addEventListener("click", exportItemHistory);
  ["leaderboardStartDate","leaderboardEndDate"].forEach(id => $(id)?.addEventListener("change", () => {
    state.leaderboard.allDates = false;
    renderLeaderboard();
  }));
  $("leaderboardTodayBtn")?.addEventListener("click", () => {
    state.leaderboard.allDates = false;
    const today = todayValue();
    $("leaderboardStartDate").value = today;
    $("leaderboardEndDate").value = today;
    renderLeaderboard();
  });
  $("leaderboardWeekBtn")?.addEventListener("click", () => {
    state.leaderboard.allDates = false;
    const now = new Date();
    const monday = new Date(now.getFullYear(),now.getMonth(),now.getDate() - (now.getDay()+6)%7);
    $("leaderboardStartDate").value = localDateKey(monday);
    $("leaderboardEndDate").value = todayValue();
    renderLeaderboard();
  });
  $("leaderboardAllBtn")?.addEventListener("click", () => {
    state.leaderboard.allDates = true;
    $("leaderboardStartDate").value = "";
    $("leaderboardEndDate").value = "";
    renderLeaderboard();
  });
  $("leaderboardRefreshBtn")?.addEventListener("click", async () => {
    const button = $("leaderboardRefreshBtn");
    if (!button) return;
    button.disabled = true;
    try {
      if (!state.isDemoMode && typeof window.loadHistory === "function") await window.loadHistory();
      renderLeaderboard();
    } catch(err) {
      const status = $("leaderboardLoadStatus");
      if (status) status.textContent = "History refresh failed: " + (err?.message || String(err));
    } finally {button.disabled = false;}
  });
  $("leaderboardSearch")?.addEventListener("input", renderLeaderboard);
  $("exportLeaderboardBtn")?.addEventListener("click", exportLeaderboardCsv);
  $("saveSettingsBtn")?.addEventListener("click", saveSettings);
  $("legalConsent")?.addEventListener("change", syncLoginConsent);
  $("termsAgree")?.addEventListener("change", () => {
    if ($("acceptTermsBtn")) $("acceptTermsBtn").disabled = !$("termsAgree").checked;
  });
  $("acceptTermsBtn")?.addEventListener("click", acceptTerms);
  $("declineTermsBtn")?.addEventListener("click", declineTerms);
  $("closeHistoryModalBtn")?.addEventListener("click", closeHistoryModal);
  $("saveHistoryEditBtn")?.addEventListener("click", saveHistoryEdit);
  $("deleteHistoryRecordBtn")?.addEventListener("click", deleteHistoryRecord);
  $("closePutawayDailyModalBtn")?.addEventListener("click", closePutawayDailyModal);
  $("applyPutawayLogFiltersBtn")?.addEventListener("click", renderPutawayLogs);
  $("clearPutawayLogFiltersBtn")?.addEventListener("click", clearPutawayLogFilters);
  $("todayPutawayLogsBtn")?.addEventListener("click", showTodayPutawayLogs);
  $("refreshPutawayLogsBtn")?.addEventListener("click", refreshPutawayLogs);

  document.querySelectorAll(".exportBtn").forEach((btn) => {
    btn.addEventListener("click", () => exportCsv(btn.dataset.export));
  });

  document.querySelectorAll(".productionExportBtn").forEach((btn) => {
    btn.addEventListener("click", () => exportProductionCsv(btn.dataset.export));
  });

  document.querySelectorAll(".leaderboard-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchLeaderboardView(btn.dataset.leaderboardView));
  });

  document.addEventListener("input", (e) => {
    if (isPutawayDraftField(e.target)) {
      if (e.target.closest("#putawayBody")) updatePutawayStats();
      debouncedSavePutawayDraft();
    }
    if (e.target.closest("#cycleBody")) updateCycleStats();
    if (e.target.id === "cycleWorker" && $("cycleTimerEmployee")) $("cycleTimerEmployee").value = e.target.value;
    if (e.target.id === "cycleId" && $("cycleTimerCountId")) $("cycleTimerCountId").value = e.target.value;
    if (e.target.id === "cycleDate" && $("cycleTimerDate")) $("cycleTimerDate").value = e.target.value;

    if (e.target.closest("#pickingBody")) {
      if (e.target.classList.contains("pick-picked") || e.target.classList.contains("pick-required")) {
        autoStatusForRow(e.target.closest("tr"));
      }

      updatePickingStats();
    }
  });

  document.addEventListener("change", (e) => {
    if (e.target.id === "cycleWorker" && $("cycleTimerEmployee")) $("cycleTimerEmployee").value = e.target.value;
    if (e.target.id === "cycleId" && $("cycleTimerCountId")) $("cycleTimerCountId").value = e.target.value;
    if (e.target.id === "cycleDate" && $("cycleTimerDate")) $("cycleTimerDate").value = e.target.value;
    if (isPutawayDraftField(e.target)) {
      updatePutawayStats();
      flushPutawayDraftSave({ statusMessage: "All changes saved" });
    }
    if (e.target.id === "putawayLogEmployeeFilter" || e.target.id === "putawayLogStartFilter" || e.target.id === "putawayLogEndFilter") {
      renderPutawayLogs();
    }
    if (e.target.closest("#pickingBody")) updatePickingStats();
    if (e.target.closest("#cycleBody")) updateCycleStats();
  });

  document.addEventListener("click", (e) => {
    const startItemBtn = e.target.closest(".startItemTimerBtn");
    if (startItemBtn) {
      startCycleItemTimer(startItemBtn.closest("tr"));
      return;
    }

    const endItemBtn = e.target.closest(".endItemTimerBtn");
    if (endItemBtn) {
      endCycleItemTimer(endItemBtn.closest("tr"));
      return;
    }

    const reviewBtn = e.target.closest(".delayReviewBtn");
    if (reviewBtn) {
      reviewDelayNote(reviewBtn.dataset.timerId, reviewBtn.dataset.delayId, reviewBtn.dataset.status);
    }
  });

  document.addEventListener(
    "blur",
    (e) => {
      if (isPutawayDraftField(e.target)) {
        flushPutawayDraftSave();
      }
    },
    true
  );

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushPutawayDraftSave({ force: true, statusMessage: "All changes saved" });
    }
  });

  window.addEventListener("pagehide", () => {
    flushPutawayDraftSave({ force: true, statusMessage: "All changes saved" });
  });

  window.addEventListener("beforeunload", () => {
    flushPutawayDraftSave({ force: true, statusMessage: "All changes saved" });
  });

  syncLoginConsent();
}

function switchTab(tab) {
  if (["cycle", "picking"].includes(tab)) {
    tab = "putaway";
  }

  document.querySelectorAll(".tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });

  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.remove("active");
  });

  const panel = $(`${tab}Tab`);
  if (panel) panel.classList.add("active");

  if (tab === "putaway") {
    restorePutawayDraft();
    renderPutawayLogs();
  }
  if (tab === "history") loadHistory();
  if (tab === "itemHistory") renderItemHistory();
  if (tab === "leaderboard") renderLeaderboard();
  if (tab === "settings") syncSettingsUi();
  if (tab === "cycleProduction") renderCycleProductionDashboard();
}

function legalUserId(user = state.user) {
  return String(user?.uid || user?.email || "");
}

function hasAcceptedTerms(user = state.user) {
  const record = readJson(TERMS_STORAGE_KEY, null);
  return Boolean(
    record?.accepted &&
    record.version === TERMS_VERSION &&
    record.userId === legalUserId(user)
  );
}

function hasLoginConsent() {
  return Boolean($("legalConsent")?.checked);
}

function syncLoginConsent() {
  const accepted = hasLoginConsent();
  if ($("loginBtn")) $("loginBtn").disabled = !accepted;
  if ($("demoLoginBtn")) $("demoLoginBtn").disabled = !accepted;
}

function resetLoginConsent() {
  if ($("legalConsent")) $("legalConsent").checked = false;
  syncLoginConsent();
}

function showTermsModal() {
  if (hasAcceptedTerms(state.user)) return;
  if ($("termsAgree")) $("termsAgree").checked = false;
  if ($("acceptTermsBtn")) $("acceptTermsBtn").disabled = true;
  $("termsModal")?.classList.remove("hidden");
  $("termsModal")?.setAttribute("aria-hidden", "false");
}

function hideTermsModal() {
  $("termsModal")?.classList.add("hidden");
  $("termsModal")?.setAttribute("aria-hidden", "true");
}

async function recordTermsAcceptance(user = state.user) {
  const record = {
    accepted: true,
    version: TERMS_VERSION,
    acceptedAt: new Date().toISOString(),
    userEmail: user?.email || "",
    userId: legalUserId(user)
  };

  writeJson(TERMS_STORAGE_KEY, record);

  if (!state.isDemoMode && user?.uid && window.db) {
    try {
      const acceptanceId = `${user.uid}_${TERMS_VERSION}`;
      await db.collection("termsAcceptances").doc(acceptanceId).set({
        ...record,
        userAgent: navigator.userAgent,
        termsSummary: "WarehouseOS Terms of Use and Privacy Policy accepted."
      }, { merge: true });
      writeJson(TERMS_STORAGE_KEY, { ...record, serverAcceptanceId: acceptanceId });
    } catch (err) {
      console.warn("Terms acceptance saved locally only:", err);
    }
  }

  return record;
}

async function acceptTerms() {
  if (!$("termsAgree")?.checked) return;

  await recordTermsAcceptance(state.user);
  hideTermsModal();

  if (!state.isDemoMode && state.user) {
    await loadAllData();
  }
}

function declineTerms() {
  alert("You must accept the terms before using WarehouseOS.");
  logoutCurrentUser();
}

function watchAuth() {
  auth.onAuthStateChanged(async (user) => {
    if (state.isDemoMode) return;

    state.user = user;
    syncShell();

    if (user) {
      if (pendingLegalConsent) {
        await recordTermsAcceptance(user);
        pendingLegalConsent = false;
        resetLoginConsent();
      }

      if (!hasAcceptedTerms(user)) {
        clearLoadedState();
        showTermsModal();
        return;
      }

      hideTermsModal();
      await loadAllData();
      return;
    }

    pendingLegalConsent = false;
    hideTermsModal();
    clearLoadedState();
  });
}

function syncShell() {
  const signedIn = !!state.user;

  $("loginPanel")?.classList.toggle("hidden", signedIn);
  $("appPanel")?.classList.toggle("hidden", !signedIn);
  $("logoutBtn")?.classList.toggle("hidden", !signedIn);
  $("demoBanner")?.classList.toggle("hidden", !state.isDemoMode);

  if ($("logoutBtn")) {
    $("logoutBtn").textContent = state.isDemoMode ? "Exit Demo" : "Logout";
  }

  if ($("userBadge")) {
    $("userBadge").textContent = state.isDemoMode
      ? "Demo Mode"
      : state.user?.email || "Signed out";
  }

  document.body.classList.toggle("demo-mode", state.isDemoMode);
  syncSettingsUi();
  if (signedIn) restorePutawayDraft();
}

function clearLoadedState() {
  state.employees = [];
  state.putawayLogs = [];
  state.cycleSessions = [];
  state.pickingSessions = [];
  state.activityLogs = [];

  resetWorkingForms();
  renderEmployees();
  renderLogs();
  renderHistory();
  renderItemHistory();
  populateEmployeeDropdowns();
}

function resetWorkingForms() {
  clearRows("putawayBody");
  clearRows("cycleBody");
  clearRows("pickingBody");
  setTodayDefaults();

  if ($("cycleId")) $("cycleId").value = "";
  if ($("pickOrder")) $("pickOrder").value = "";
}

function logoutCurrentUser() {
  if (state.isDemoMode) {
    exitDemoMode();
    return;
  }

  auth.signOut();
}

function enterDemoMode(options = {}) {
  const { silent = false, consentGiven = false } = options;
  const savedState = readDemoState();

  state.isDemoMode = true;
  state.user = { ...DEMO_USER };

  if (savedState) {
    applyDemoState(savedState);
  } else {
    applyDemoState(buildDemoState());
    persistDemoState();
  }

  resetWorkingForms();
  syncShell();
  switchTab("putaway");
  setLoginMessage("");
  updateDemoUrl(true);

  if (consentGiven) {
    recordTermsAcceptance(state.user);
    resetLoginConsent();
    hideTermsModal();
  } else if (!hasAcceptedTerms(state.user)) {
    showTermsModal();
  }

  if (!silent) {
    toast("Demo mode loaded.");
  }
}

function exitDemoMode() {
  state.isDemoMode = false;
  state.user = auth.currentUser || null;

  syncShell();
  if (state.user && hasAcceptedTerms(state.user)) {
    loadAllData();
  } else if (state.user) {
    clearLoadedState();
    showTermsModal();
  } else {
    clearLoadedState();
  }

  setLoginMessage("Demo mode ended.");
  updateDemoUrl(false);
}

function resetDemoData(options = {}) {
  if (!state.isDemoMode) return;

  const { silent = false } = options;
  applyDemoState(buildDemoState());
  resetWorkingForms();
  persistDemoState();
  switchTab("putaway");

  if (!silent) {
    toast("Demo data reset.");
  }
}

function updateDemoUrl(enabled) {
  const url = new URL(window.location.href);

  if (enabled) {
    url.searchParams.set("demo", "1");
  } else {
    url.searchParams.delete("demo");
  }

  window.history.replaceState({}, "", url);
}

function persistDemoState() {
  if (!state.isDemoMode) return;

  try {
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(snapshotDemoState()));
  } catch (err) {
    console.warn("Demo state persist failed:", err);
  }
}

function readDemoState() {
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);

    if (!Array.isArray(parsed?.employees)) {
      return null;
    }

    return {
      employees: parsed.employees || [],
      putawayLogs: parsed.putawayLogs || [],
      cycleSessions: parsed.cycleSessions || [],
      pickingSessions: parsed.pickingSessions || [],
      activityLogs: parsed.activityLogs || [],
      cycleTimers: parsed.cycleTimers || null,
      cycleProduction: parsed.cycleProduction || null,
      countCreationLog: parsed.countCreationLog || null,
      varianceResearchLog: parsed.varianceResearchLog || null,
      holdBatchLog: parsed.holdBatchLog || null,
      highRiskInventory: parsed.highRiskInventory || null,
      rootCauseLog: parsed.rootCauseLog || null,
      cycleAuditLog: parsed.cycleAuditLog || null
    };
  } catch (err) {
    console.warn("Demo state load failed:", err);
    return null;
  }
}

function snapshotDemoState() {
  return {
    employees: state.employees,
    putawayLogs: state.putawayLogs,
    cycleSessions: state.cycleSessions,
    pickingSessions: state.pickingSessions,
    activityLogs: state.activityLogs,
    cycleTimers: state.cycleTimers,
    cycleProduction: state.cycleProduction,
    countCreationLog: state.countCreationLog,
    varianceResearchLog: state.varianceResearchLog,
    holdBatchLog: state.holdBatchLog,
    highRiskInventory: state.highRiskInventory,
    rootCauseLog: state.rootCauseLog,
    cycleAuditLog: state.cycleAuditLog
  };
}

function applyDemoState(data) {
  state.employees = data.employees || [];
  state.putawayLogs = sortByCreatedAtDesc(data.putawayLogs || []);
  state.cycleSessions = sortByCreatedAtDesc(data.cycleSessions || []);
  state.pickingSessions = sortByCreatedAtDesc(data.pickingSessions || []);
  state.activityLogs = sortByCreatedAtDesc(data.activityLogs || []);
  applyDemoCycleProductionState(data);

  renderEmployees();
  renderLogs();
  renderHistory();
  renderItemHistory();
  populateEmployeeDropdowns();
}

function applyDemoCycleProductionState(data = {}) {
  const fallback = buildDemoCycleProductionState();
  state.cycleTimers = Array.isArray(data.cycleTimers) ? data.cycleTimers : fallback.cycleTimers;
  state.cycleProduction = Array.isArray(data.cycleProduction) ? data.cycleProduction : fallback.cycleProduction;
  state.countCreationLog = Array.isArray(data.countCreationLog) ? data.countCreationLog : fallback.countCreationLog;
  state.varianceResearchLog = Array.isArray(data.varianceResearchLog) ? data.varianceResearchLog : fallback.varianceResearchLog;
  state.holdBatchLog = Array.isArray(data.holdBatchLog) ? data.holdBatchLog : fallback.holdBatchLog;
  state.highRiskInventory = Array.isArray(data.highRiskInventory) ? data.highRiskInventory : fallback.highRiskInventory;
  state.rootCauseLog = Array.isArray(data.rootCauseLog) ? data.rootCauseLog : fallback.rootCauseLog;
  state.cycleAuditLog = Array.isArray(data.cycleAuditLog) ? data.cycleAuditLog : fallback.cycleAuditLog;
}

function buildDemoState() {
  const employees = [
    createDemoEmployee("emp-ava", "Ava Patel", "Put Away", true, 9),
    createDemoEmployee("emp-diego", "Diego Martinez", "Put Away", true, 7),
    createDemoEmployee("emp-jordan", "Jordan Lee", "Put Away", true, 6),
    createDemoEmployee("emp-maya", "Maya Chen", "Lead", true, 12),
    createDemoEmployee("emp-noah", "Noah Brooks", "Put Away", false, 4)
  ];

  const putawayLogs = [
    {
      id: "put-demo-1",
      worker: "Ava Patel",
      date: demoDate(0),
      dockToStockMinutes: 46,
      lines: [
        { line: 1, item: "SKU-4401", qty: 24, location: "A1-04", notes: "Top rack reserve" },
        { line: 2, item: "SKU-1188", qty: 12, location: "B2-09", notes: "Fast mover refill" },
        { line: 3, item: "SKU-7720", qty: 18, location: "C1-02", notes: "Received sealed" }
      ],
      lineCount: 3,
      totalQty: 54,
      createdAt: demoTimestamp(0, 8, 4)
    },
    {
      id: "put-demo-2",
      worker: "Maya Chen",
      date: demoDate(1),
      dockToStockMinutes: 52,
      lines: [
        { line: 1, item: "SKU-9042", qty: 8, location: "D4-01", notes: "Overflow pallet" },
        { line: 2, item: "SKU-2207", qty: 30, location: "A3-07", notes: "Split between cases" }
      ],
      lineCount: 2,
      totalQty: 38,
      createdAt: demoTimestamp(1, 14, 2)
    }
  ];

  const cycleSessions = [
    {
      id: "cycle-demo-1",
      counter: "Diego Martinez",
      date: demoDate(0),
      countId: "COUNT-0531-A",
      lines: [
        {
          line: 1,
          item: "SKU-1188",
          description: "24in Packing Tape",
          location: "B2-09",
          systemQty: 48,
          countedQty: 48,
          variance: 0,
          reason: "Count Verified",
          done: true
        },
        {
          line: 2,
          item: "SKU-7720",
          description: "Dock Seal Kit",
          location: "C1-02",
          systemQty: 22,
          countedQty: 20,
          variance: -2,
          reason: "Short Pick",
          done: true
        },
        {
          line: 3,
          item: "SKU-5521",
          description: "Safety Gloves Large",
          location: "E1-03",
          systemQty: 36,
          countedQty: 36,
          variance: 0,
          reason: "Count Verified",
          done: true
        }
      ],
      lineCount: 3,
      varianceLines: 1,
      createdAt: demoTimestamp(0, 10, 35)
    },
    {
      id: "cycle-demo-2",
      counter: "Maya Chen",
      date: demoDate(2),
      countId: "COUNT-0529-B",
      lines: [
        {
          line: 1,
          item: "SKU-2207",
          description: "Stretch Wrap",
          location: "A3-07",
          systemQty: 15,
          countedQty: 17,
          variance: 2,
          reason: "Receiving Error",
          done: true
        }
      ],
      lineCount: 1,
      varianceLines: 1,
      createdAt: demoTimestamp(2, 15, 22)
    }
  ];

  const pickingSessions = [
    {
      id: "pick-demo-1",
      picker: "Jordan Lee",
      date: demoDate(0),
      orderNumber: "SXFR205813",
      lines: [
        {
          line: 1,
          item: "SKU-4401",
          description: "Blue Tote 18L",
          slot: "A1-04",
          fromSlot: "A1-04",
          requiredQty: 10,
          availableQty: 14,
          pickedQty: 10,
          remainingQty: 0,
          status: "Picked",
          uom: "EA",
          notes: ""
        },
        {
          line: 2,
          item: "SKU-9042",
          description: "Pallet Corner Boards",
          slot: "D4-01",
          fromSlot: "D4-01",
          requiredQty: 6,
          availableQty: 5,
          pickedQty: 5,
          remainingQty: 1,
          status: "Short",
          uom: "EA",
          notes: "1 short, waiting replenishment"
        },
        {
          line: 3,
          item: "SKU-5521",
          description: "Safety Gloves Large",
          slot: "E1-03",
          fromSlot: "E1-03",
          requiredQty: 12,
          availableQty: 18,
          pickedQty: 12,
          remainingQty: 0,
          status: "Picked",
          uom: "PR",
          notes: ""
        }
      ],
      lineCount: 3,
      totalPicked: 27,
      issueLines: 1,
      createdAt: demoTimestamp(0, 13, 42)
    },
    {
      id: "pick-demo-2",
      picker: "Noah Brooks",
      date: demoDate(1),
      orderNumber: "SO2405308",
      lines: [
        {
          line: 1,
          item: "SKU-1188",
          description: "24in Packing Tape",
          slot: "B2-09",
          fromSlot: "B2-09",
          requiredQty: 20,
          availableQty: 24,
          pickedQty: 18,
          remainingQty: 2,
          status: "Partial",
          uom: "EA",
          notes: "Last two held for QA"
        }
      ],
      lineCount: 1,
      totalPicked: 18,
      issueLines: 1,
      createdAt: demoTimestamp(1, 16, 10)
    }
  ];

  return {
    employees,
    putawayLogs,
    cycleSessions,
    pickingSessions,
    activityLogs: buildDemoActivityLogs(putawayLogs, cycleSessions, pickingSessions),
    ...buildDemoCycleProductionState()
  };
}

function createDemoEmployee(id, name, role, active, daysAgo) {
  return {
    id,
    name,
    role,
    active,
    createdAt: demoTimestamp(daysAgo, 9, 0),
    createdBy: DEMO_USER.uid,
    createdByEmail: DEMO_USER.email
  };
}

function buildDemoActivityLogs(putawayLogs, cycleSessions, pickingSessions) {
  const activityLogs = [
    ...putawayLogs.flatMap((session) => createActivityEntries("putaway", session, session.lines, session.createdAt)),
    ...cycleSessions.flatMap((session) => createActivityEntries("cycleCount", session, session.lines, session.createdAt)),
    ...pickingSessions.flatMap((session) => createActivityEntries("orderPicking", session, session.lines, session.createdAt))
  ];

  return sortByCreatedAtDesc(activityLogs);
}

function demoDate(daysAgo) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return localDateKey(date);
}

function demoDateTimeLocal(daysAgo, hours, minutes) {
  const date = new Date();
  date.setSeconds(0, 0);
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hours, minutes, 0, 0);
  return formatDateTimeLocal(date);
}

function demoTimestamp(daysAgo, hours, minutes) {
  const date = new Date();
  date.setSeconds(0, 0);
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
}

function formatDateTimeLocal(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function sortByCreatedAtDesc(rows) {
  return [...rows].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

function createLocalId(prefix) {
  if (window.crypto?.randomUUID) {
    return `${prefix}-${window.crypto.randomUUID()}`;
  }

  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

async function login() {
  if (state.isDemoMode) {
    state.isDemoMode = false;
    updateDemoUrl(false);
  }

  const email = $("emailInput")?.value.trim();
  const password = $("passwordInput")?.value;

  if (!email || !password) return setLoginMessage("Enter email and password.");
  if (!hasLoginConsent()) {
    return setLoginMessage("You must agree to the Terms of Use and Privacy Policy.");
  }

  try {
    pendingLegalConsent = true;
    await auth.signInWithEmailAndPassword(email, password);
    setLoginMessage("");
  } catch (err) {
    pendingLegalConsent = false;
    setLoginMessage(err.message);
  }
}

async function resetPassword() {
  const email = $("emailInput")?.value.trim();

  if (!email) return setLoginMessage("Enter your email first.");

  try {
    await auth.sendPasswordResetEmail(email);
    setLoginMessage("Password reset email sent.");
  } catch (err) {
    setLoginMessage(err.message);
  }
}

function setLoginMessage(msg) {
  if ($("loginMessage")) $("loginMessage").textContent = msg;
}

function setUploadMessage(msg) {
  if ($("uploadMessage")) $("uploadMessage").textContent = msg;
}

async function loadAllData() {
  if (state.isDemoMode) return;

  try {
    await loadCollection(COLLECTIONS.employees, "employees");

    renderEmployees();
    renderLogs();
    populateEmployeeDropdowns();
    initializeCycleProductionData();
    renderCyclePacketTimer();
    renderCycleProductionDashboard();
  } catch (err) {
    console.error("Load data failed:", err);
    toast("Load failed: " + err.message);
  }
}

async function loadCollection(collection, key) {
  const snap = await db
    .collection(collection)
    .orderBy("createdAt", "desc")
    .limit(200)
    .get();

  state[key] = snap.docs.map((doc) => ({
    id: doc.id,
    ...doc.data()
  }));
}

async function loadHistory() {
  if (state.isDemoMode) {
    renderHistory();
    toast("History refreshed.");
    return;
  }

  try {
    await loadCollection(COLLECTIONS.putaway, "putawayLogs");
    renderLogs();
    renderHistory();
    toast("History refreshed.");
  } catch (err) {
    console.error("History load failed:", err);
    toast("History failed: " + err.message);
  }
}

function currentOperatorName() {
  return state.settings.operatorName || state.user?.email || $("putWorker")?.value || "Warehouse Operator";
}

function isRoleOwner() {
  return String(state.user?.email || "").toLowerCase() === ROLE_OWNER_EMAIL;
}

function canResetTimer() {
  return isRoleOwner() || ["lead", "manager", "admin"].includes(String(state.settings.operatorRole || "").toLowerCase());
}

function timerSeconds() {
  if (!state.timer.startedAt) return Math.round(Number(state.timer.elapsedMinutes || 0) * 60);
  const start = new Date(state.timer.startedAt).getTime();
  const end = state.timer.stoppedAt ? new Date(state.timer.stoppedAt).getTime() : Date.now();
  return Math.max(0, Math.round((end - start) / 1000));
}

function timerMinutes() {
  return Math.round((timerSeconds() / 60) * 100) / 100;
}

function formatTimer(seconds) {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return [hrs, mins, secs].map((part) => String(part).padStart(2, "0")).join(":");
}

function formatDateTime(value) {
  if (!value) return "-";
  const date = parseDateValue(value);
  return date ? date.toLocaleString() : value;
}

function renderReceivingTimer() {
  const minutes = timerMinutes();
  if ($("receivingClock")) $("receivingClock").textContent = formatTimer(timerSeconds());
  if ($("dockToStockStat")) $("dockToStockStat").textContent = minutes;
  if ($("dockToStockSheetStat")) $("dockToStockSheetStat").textContent = minutes;
  if ($("timerStatus")) $("timerStatus").textContent = titleCase(state.timer.status || "idle");
  if ($("timerStartedBy")) $("timerStartedBy").textContent = state.timer.startedByName || "-";
  if ($("timerStartedAt")) $("timerStartedAt").textContent = formatDateTime(state.timer.startedAt);
  if ($("timerStoppedBy")) $("timerStoppedBy").textContent = state.timer.stoppedByName || "-";
  if ($("timerStoppedAt")) $("timerStoppedAt").textContent = formatDateTime(state.timer.stoppedAt);
}

function persistTimer() {
  state.timer.elapsedMinutes = timerMinutes();
  writeJson(TIMER_STORAGE_KEY, state.timer);
}

function startReceivingTimer() {
  if (state.timer.status === "running") return;
  state.timer = {
    status: "running",
    startedAt: new Date().toISOString(),
    startedBy: state.user?.email || "",
    startedByName: currentOperatorName(),
    stoppedAt: "",
    stoppedBy: "",
    stoppedByName: "",
    elapsedMinutes: 0
  };
  persistTimer();
  addReceivingActivity("Started");
  renderReceivingTimer();
}

function stopReceivingTimer() {
  if (state.timer.status !== "running") return;
  state.timer.stoppedAt = new Date().toISOString();
  state.timer.stoppedBy = state.user?.email || "";
  state.timer.stoppedByName = currentOperatorName();
  state.timer.status = "stopped";
  persistTimer();
  addReceivingActivity("Stopped");
  renderReceivingTimer();
}

function resetReceivingTimer() {
  if (!canResetTimer()) return toast("Only a Lead/Admin or Brandon can reset the timer.");
  state.timer = { status: "idle", elapsedMinutes: 0 };
  writeJson(TIMER_STORAGE_KEY, state.timer);
  renderReceivingTimer();
}

function addReceivingActivity(status) {
  const entry = {
    type: "receiving",
    employee: currentOperatorName(),
    date: todayValue(),
    item: "",
    description: "Receiving Timer",
    qty: timerMinutes(),
    location: "Dock",
    status,
    notes: `Receiving minutes: ${timerMinutes()}`,
    createdAt: new Date().toISOString(),
    createdBy: state.user?.uid || "",
    createdByEmail: state.user?.email || ""
  };
  state.activityLogs = sortByCreatedAtDesc([entry, ...state.activityLogs]).slice(0, 500);
  if (state.isDemoMode) persistDemoState();
  renderItemHistory();
}

function titleCase(value) {
  return String(value || "").replace(/^\w/, (letter) => letter.toUpperCase());
}

function syncSettingsUi() {
  if (!state.settings.operatorName) {
    state.settings.operatorName = state.user?.email || "";
  }
  if ($("operatorName")) $("operatorName").value = state.settings.operatorName || "";
  if ($("operatorRole")) {
    $("operatorRole").value = state.settings.operatorRole || "worker";
    $("operatorRole").disabled = !isRoleOwner();
  }
  if ($("employeeRole")) $("employeeRole").disabled = !isRoleOwner();
  if ($("roleLockNotice")) {
    $("roleLockNotice").textContent = isRoleOwner()
      ? "Brandon access detected. Role changes are enabled."
      : "Only brandon.evanshine@chadwellsupply.com can change operator roles.";
  }
  renderReceivingTimer();
}

function saveSettings() {
  state.settings.operatorName = $("operatorName")?.value.trim() || state.user?.email || "Warehouse Operator";
  if (isRoleOwner()) {
    state.settings.operatorRole = $("operatorRole")?.value || "worker";
  } else {
    state.settings.operatorRole = "worker";
  }
  writeJson(SETTINGS_STORAGE_KEY, state.settings);
  syncSettingsUi();
  toast("Settings saved.");
}

function calculateDockToStock() {
  const minutes = timerMinutes();
  if ($("dockToStockStat")) $("dockToStockStat").textContent = minutes;
  if ($("dockToStockSheetStat")) $("dockToStockSheetStat").textContent = minutes;
  return minutes;
}

function buildAllTables() {
  buildPutawayRows();
  buildCycleRows();
  buildPickingRows();
}

async function saveActivityLogs(type, sessionDoc, lines) {
  if (!lines.length) return;

  const batch = db.batch();
  const entries = createActivityEntries(type, sessionDoc, lines);

  entries.forEach((entry) => {
    const ref = db.collection(COLLECTIONS.activity).doc();

    batch.set(ref, entry);
  });

  await batch.commit();
  return entries;
}

function createActivityEntries(type, sessionDoc, lines, createdAtBase = Date.now()) {
  return lines.map((line, index) =>
    buildActivityEntry(
      type,
      sessionDoc,
      line,
      typeof createdAtBase === "string"
        ? new Date(new Date(createdAtBase).getTime() - index * 1000).toISOString()
        : new Date(createdAtBase - index * 1000).toISOString()
    )
  );
}

function buildActivityEntry(type, sessionDoc, line, createdAt) {
  const isPutaway = normalizeProcessValue(type) === "putaway";
  const putawayNumber = sessionDoc.putawayNumber || sessionDoc.sheetNumber || line.putawayNumber || line.sheetNumber || "";
  return {
    type,
    sourceCollection: isPutaway ? COLLECTIONS.putaway : historyCollection(type),
    sourceId: sessionDoc.id || line.sourceRecordId || "",
    putawayNumber,
    sheetNumber: putawayNumber,
    line: line.line || "",
    ownerEmail: sessionDoc.ownerEmail || line.ownerEmail || currentOwnerEmail(),
    tenantKey: sessionDoc.tenantKey || line.tenantKey || currentBranchId(),
    branchId: sessionDoc.branchId || line.branchId || currentBranchId(),
    companyId: sessionDoc.companyId || line.companyId || "warehouse-ops",
    employee: sessionDoc.employeeName || sessionDoc.worker || sessionDoc.counter || sessionDoc.picker || "",
    employeeUid: sessionDoc.workerUid || sessionDoc.createdBy || "",
    employeeEmail: sessionDoc.workerEmail || sessionDoc.createdByEmail || "",
    date: sessionDoc.date || "",
    item: line.item || line.itemNumber || "",
    description: line.description || "",
    qty: Number(line.qty ?? line.quantity ?? line.pickedQty ?? line.countedQty ?? 0),
    systemQty: Number(line.systemQty || 0),
    countedQty: Number(line.countedQty || 0),
    requiredQty: Number(line.requiredQty || 0),
    pickedQty: Number(line.pickedQty || 0),
    remainingQty: Number(line.remainingQty || 0),
    availableQty: Number(line.availableQty || 0),
    variance: Number(line.variance || 0),
    location: line.location || line.binLocation || line.slot || line.fromSlot || "",
    uom: line.uom || "",
    dockToStockMinutes: Number(sessionDoc.dockToStockMinutes || 0),
    status: line.status || sessionDoc.status || "",
    reason: line.reason || "",
    notes: line.notes || "",
    completedDate: sessionDoc.completedDate || sessionDoc.date || line.workDate || String(createdAt || "").slice(0, 10),
    timestamp: createdAt,
    dedupeKey: isPutaway ? [sessionDoc.id || "", putawayNumber, sessionDoc.date || "", line.line || "", line.itemNumber || line.item || "", line.quantity ?? line.qty ?? ""].join("|").toLowerCase() : "",
    createdAt,
    createdBy: state.user?.uid || "",
    createdByEmail: state.user?.email || ""
  };
}

function appendDemoActivityEntries(type, sessionDoc, lines) {
  state.activityLogs = sortByCreatedAtDesc([
    ...createActivityEntries(type, sessionDoc, lines),
    ...state.activityLogs
  ]);
}

function buildPutawayRows(rowCount = 25) {
  const body = $("putawayBody");
  if (!body) return;

  body.innerHTML = "";

  for (let i = 1; i <= rowCount; i++) {
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr class="putaway-row">
        <td data-label="Line" class="putaway-line-number">${i}</td>
        <td data-label="Item #"><input class="item-input put-item" placeholder="Item #" /></td>
        <td data-label="Qty"><input class="qty-input put-qty" type="number" min="0" placeholder="Qty" /></td>
        <td data-label="Bin / Location"><input class="loc-input put-location" placeholder="Bin / Location" /></td>
        <td data-label="Notes"><input class="desc-input put-notes" placeholder="Notes" /></td>
      </tr>
    `
    );
  }
}

function buildCycleRows(rowCount = 25) {
  const body = $("cycleBody");
  if (!body) return;

  body.innerHTML = "";

  for (let i = 1; i <= rowCount; i++) {
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${i}</td>
        <td><input class="item-input cycle-item" placeholder="Item #" /></td>
        <td><input class="desc-input cycle-desc" placeholder="Description" /></td>
        <td><input class="loc-input cycle-location" placeholder="Location" /></td>
        <td><input class="qty-input cycle-system" type="number" min="0" placeholder="System" /></td>
        <td><input class="qty-input cycle-counted" type="number" min="0" placeholder="Counted" /></td>
        <td class="cycle-variance">0</td>
        <td>
          <select class="cycle-reason">
            <option>Count Verified</option>
            <option>Misplaced Inventory</option>
            <option>Short Pick</option>
            <option>Over Pick</option>
            <option>Receiving Error</option>
            <option>Putaway Error</option>
            <option>Transfer Error</option>
            <option>Damage</option>
            <option>Recount Required</option>
          </select>
        </td>
        <td><input class="cycle-done" type="checkbox" /></td>
        <td>
          <div class="row-actions item-timing-actions">
            <button class="startItemTimerBtn" type="button">Start</button>
            <button class="endItemTimerBtn" type="button">End</button>
            <span class="item-minutes">0 min</span>
          </div>
        </td>
        <td>
          <select class="cycle-item-delay">
            <option>Normal</option>
            <option>Mixed Product</option>
            <option>Wrong Bin</option>
            <option>Product Not Found</option>
            <option>Multiple Locations</option>
            <option>Damaged Product</option>
            <option>UOM Issue</option>
            <option>Waiting For Lift</option>
            <option>Waiting For Supervisor</option>
            <option>Hold Batch Research</option>
            <option>Overstock Investigation</option>
            <option>Count Sheet Issue</option>
            <option>GP/System Issue</option>
            <option>Other</option>
          </select>
          <input class="desc-input cycle-item-delay-notes" placeholder="Item delay notes" />
        </td>
      </tr>
    `
    );
  }
}

function buildPickingRows(rowCount = 25) {
  const body = $("pickingBody");
  if (!body) return;

  body.innerHTML = "";

  for (let i = 1; i <= rowCount; i++) {
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${i}</td>
        <td><input class="item-input pick-item" placeholder="Item #" /></td>
        <td><input class="desc-input pick-desc" placeholder="Description" /></td>
        <td><input class="loc-input pick-slot" placeholder="From Slot" /></td>
        <td><input class="qty-input pick-required" type="number" min="0" placeholder="Required" /></td>
        <td><input class="qty-input pick-available" type="number" min="0" placeholder="Available" /></td>
        <td><input class="qty-input pick-picked" type="number" min="0" placeholder="Picked" /></td>
        <td class="pick-remaining">0</td>
        <td>
          <select class="pick-status">
            <option>Pending</option>
            <option>Partial</option>
            <option>Picked</option>
            <option>Overpicked</option>
            <option>Short</option>
            <option>Damaged</option>
            <option>Wrong Slot</option>
          </select>
        </td>
        <td><input class="uom-input pick-uom" placeholder="UM" /></td>
        <td><input class="desc-input pick-notes" placeholder="Notes" /></td>
      </tr>
    `
    );
  }
}

/* ---------------------------
   WORKSHEET UPLOADS
---------------------------- */

async function loadCycleCountFile() {
  const file = $("cycleFileUpload")?.files?.[0];

  if (!file) {
    setCycleUploadMessage("Choose a cycle count file first.");
    return toast("Choose a cycle count file first.");
  }

  try {
    const rows = await readWorksheetRows(file);
    const parsedLines = parseCycleUploadRows(rows);

    if (!parsedLines.length) {
      setCycleUploadMessage("No cycle count rows found.");
      return toast("No cycle count rows found.");
    }

    fillCycleTableFromUpload(parsedLines);
    setCycleUploadMessage(`Loaded ${parsedLines.length} cycle count lines from ${file.name}.`);
    toast(`Loaded ${parsedLines.length} cycle count lines.`);
  } catch (err) {
    console.error("Cycle count upload failed:", err);
    setCycleUploadMessage("Upload failed: " + err.message);
    toast("Upload failed: " + err.message);
  }
}

async function readWorksheetRows(file) {
  const extension = file.name.split(".").pop().toLowerCase();

  if (extension === "pdf") {
    const text = await readPdfText(file);
    return text
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s{2,}|\t|,/).map((cell) => cell.trim()))
      .filter((row) => row.some(Boolean));
  }

  if (typeof XLSX === "undefined") {
    throw new Error("Excel reader failed to load. Refresh the page and try again.");
  }

  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];

  return XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
    raw: false
  });
}

async function readPdfText(file) {
  if (typeof pdfjsLib === "undefined") {
    throw new Error("PDF reader failed to load. Refresh the page and try again.");
  }

  const data = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const pages = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => item.str).join(" "));
  }

  const text = pages.join("\n").trim();
  if (text) return text;

  if (typeof Tesseract === "undefined") {
    throw new Error("PDF text was empty and OCR is unavailable.");
  }

  const ocrPages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: context, viewport }).promise;
    const result = await Tesseract.recognize(canvas, "eng");
    ocrPages.push(result.data.text || "");
  }
  return ocrPages.join("\n");
}

function parseCycleUploadRows(rows) {
  const headerIndex = rows.findIndex((row) => row.map(cleanHeader).some((cell) => cell.includes("ITEM")));
  const headers = (headerIndex >= 0 ? rows[headerIndex] : []).map(cleanHeader);
  const col = buildFlexibleColumnMap(headers);
  const start = headerIndex >= 0 ? headerIndex + 1 : 0;
  const parsed = [];

  for (let i = start; i < rows.length; i++) {
    const row = rows[i];
    const item = getFlexibleCell(row, col, ["ITEM #", "ITEM", "ITEM NUMBER", "SKU"]);
    const description = getFlexibleCell(row, col, ["DESCRIPTION", "DESC"]);
    const location = getFlexibleCell(row, col, ["LOCATION", "BIN", "BIN LOC", "SLOT"]);
    const systemQty = toNumber(getFlexibleCell(row, col, ["SYSTEM QTY", "ON HAND QTY", "ON HAND", "QOH"]));
    const countedQty = toNumber(getFlexibleCell(row, col, ["COUNTED QTY", "COUNT QTY", "COUNTED", "COUNT"]));
    const variance = countedQty - systemQty;
    const reason = getFlexibleCell(row, col, ["REASON", "NOTES"]) || (variance === 0 ? "Count Verified" : "Recount Required");

    if (!item && !description && !location) continue;
    parsed.push({ item, description, location, systemQty, countedQty, variance, reason, done: false });
  }

  return parsed;
}

function buildFlexibleColumnMap(headers) {
  const map = {};
  headers.forEach((header, index) => {
    if (header) map[header] = index;
  });
  return map;
}

function getFlexibleCell(row, col, names) {
  for (const name of names) {
    const key = cleanHeader(name);
    if (col[key] !== undefined) return getCell(row, col[key]);
  }
  return "";
}

function fillCycleTableFromUpload(lines) {
  const rowCount = Math.max(25, lines.length);
  buildCycleRows(rowCount);
  const tableRows = [...document.querySelectorAll("#cycleBody tr")];

  lines.forEach((line, index) => {
    const row = tableRows[index];
    if (!row) return;
    setRowValue(row, ".cycle-item", line.item);
    setRowValue(row, ".cycle-desc", line.description);
    setRowValue(row, ".cycle-location", line.location);
    setRowValue(row, ".cycle-system", line.systemQty);
    setRowValue(row, ".cycle-counted", line.countedQty);
    setRowValue(row, ".cycle-reason", line.reason);
    if (row.querySelector(".cycle-done")) row.querySelector(".cycle-done").checked = Boolean(line.done);
  });

  updateCycleStats();
}

function setCycleUploadMessage(msg) {
  if ($("cycleUploadMessage")) $("cycleUploadMessage").textContent = msg || "";
}

async function loadPickTicketFile() {
  const fileInput = $("pickFileUpload");
  const file = fileInput?.files?.[0];

  if (!file) {
    setUploadMessage("Choose a pick ticket file first.");
    return toast("Choose a pick ticket file first.");
  }

  try {
    if (typeof XLSX === "undefined") {
      throw new Error("Excel reader failed to load. Refresh the page and try again.");
    }

    const data = await file.arrayBuffer();
    const workbook = XLSX.read(data, { type: "array" });
    const firstSheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[firstSheetName];

    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      defval: "",
      raw: false
    });

    const orderNumber = extractOrderNumber(rows);
    if ($("pickOrder") && orderNumber) $("pickOrder").value = orderNumber;

    const parsedLines = parsePickTicketRows(rows, orderNumber);

    if (!parsedLines.length) {
      setUploadMessage("No picking lines found. Make sure the sheet has BIN LOC and ITEM # headers.");
      return toast("No picking lines found.");
    }

    fillPickingTableFromUpload(parsedLines);

    setUploadMessage(`Loaded ${parsedLines.length} picking lines from ${file.name}.`);
    toast(`Loaded ${parsedLines.length} picking lines.`);
  } catch (err) {
    console.error("Pick ticket upload failed:", err);
    setUploadMessage("Upload failed: " + err.message);
    toast("Upload failed: " + err.message);
  }
}

function parsePickTicketRows(rows, orderNumber = "") {
  const headerRowIndex = findPickTicketHeaderRow(rows);

  if (headerRowIndex === -1) {
    return [];
  }

  const headers = rows[headerRowIndex].map(cleanHeader);
  const col = buildColumnMap(headers);

  const parsedLines = [];

  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i];

    const binLoc = getCell(row, col["BIN LOC"]);
    const item = getCell(row, col["ITEM #"]);
    const requiredQty = toNumber(getCell(row, col["ORDER QTY"]));
    const pickedQtyRaw = getCell(row, col["PICK QTY"]);
    const pickedQty = pickedQtyRaw === "" ? 0 : toNumber(pickedQtyRaw);
    const availableQty = toNumber(getCell(row, col["AVAIL"]));
    const description = getCell(row, col["DESCRIPTION"]);
    const uom = getCell(row, col["UM"]);

    const itemLooksValid =
      item &&
      !cleanHeader(item).includes("ITEM") &&
      /^[A-Z0-9-]+$/i.test(item);

    const binLooksValid =
      binLoc &&
      !cleanHeader(binLoc).includes("BIN") &&
      !cleanHeader(binLoc).includes("LOC");

    if (!itemLooksValid && !binLooksValid && !description) continue;
    if (!itemLooksValid) continue;

    parsedLines.push({
      orderNumber,
      item,
      description,
      fromSlot: binLoc,
      requiredQty,
      availableQty,
      pickedQty,
      remainingQty: requiredQty - pickedQty,
      status: getPickStatus(requiredQty, pickedQty),
      uom,
      notes: ""
    });
  }

  return parsedLines;
}

function findPickTicketHeaderRow(rows) {
  return rows.findIndex((row) => {
    const cleaned = row.map(cleanHeader);
    return cleaned.includes("BIN LOC") && cleaned.includes("ITEM #");
  });
}

function cleanHeader(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

function buildColumnMap(headers) {
  const map = {};

  headers.forEach((header, index) => {
    if (header) map[header] = index;
  });

  return map;
}

function getCell(row, index) {
  if (index === undefined || index === -1) return "";
  return String(row[index] ?? "").trim();
}

function extractOrderNumber(rows) {
  let orderNumber = "";

  rows.forEach((row) => {
    row.forEach((cell) => {
      const text = String(cell || "").trim();

      if (!text) return;

      const match = text.match(/\*?(S?XFR|XFR|SO|PO)\d+\*?/i);
      if (match) {
        orderNumber = match[0].replace(/\*/g, "").trim().toUpperCase();
      }
    });
  });

  return orderNumber;
}

function fillPickingTableFromUpload(lines) {
  const rowCount = Math.max(25, lines.length);
  buildPickingRows(rowCount);

  const tableRows = [...document.querySelectorAll("#pickingBody tr")];

  lines.forEach((line, index) => {
    const row = tableRows[index];
    if (!row) return;

    setRowValue(row, ".pick-item", line.item);
    setRowValue(row, ".pick-desc", line.description);
    setRowValue(row, ".pick-slot", line.fromSlot);
    setRowValue(row, ".pick-required", line.requiredQty);
    setRowValue(row, ".pick-available", line.availableQty);
    setRowValue(row, ".pick-picked", line.pickedQty);
    setRowValue(row, ".pick-uom", line.uom);
    setRowValue(row, ".pick-notes", line.notes);

    const statusSelect = row.querySelector(".pick-status");
    if (statusSelect) statusSelect.value = line.status;

    autoStatusForRow(row);
  });

  updatePickingStats();
}

function setRowValue(row, selector, value) {
  const el = row.querySelector(selector);
  if (el) el.value = value ?? "";
}

function getPickStatus(requiredQty, pickedQty) {
  const required = Number(requiredQty || 0);
  const picked = Number(pickedQty || 0);

  if (picked === 0) return "Pending";
  if (picked > required) return "Overpicked";
  if (picked === required) return "Picked";
  if (picked > 0 && picked < required) return "Partial";

  return "Pending";
}

function autoStatusForRow(row) {
  if (!row) return;

  const required = rowNumber(row, ".pick-required");
  const picked = rowNumber(row, ".pick-picked");

  const remainingCell = row.querySelector(".pick-remaining");
  if (remainingCell) remainingCell.textContent = required - picked;

  const statusSelect = row.querySelector(".pick-status");
  if (!statusSelect) return;

  const current = statusSelect.value;
  const manualException = ["Short", "Damaged", "Wrong Slot"].includes(current);

  if (!manualException) {
    statusSelect.value = getPickStatus(required, picked);
  }
}

/* ---------------------------
   GENERAL HELPERS / STATS
---------------------------- */

function toNumber(value) {
  const clean = String(value ?? "")
    .replace(/,/g, "")
    .replace(/[^\d.-]/g, "")
    .trim();

  const num = Number(clean);
  return Number.isFinite(num) ? num : 0;
}

function rowValue(row, selector) {
  const el = row.querySelector(selector);
  return el ? String(el.value || "").trim() : "";
}

function rowNumber(row, selector) {
  return Number(rowValue(row, selector) || 0);
}

function updatePutawayStats() {
  const rows = [...document.querySelectorAll("#putawayBody tr")];

  const used = rows.filter(
    (r) =>
      rowValue(r, ".put-item") ||
      rowValue(r, ".put-location") ||
      rowNumber(r, ".put-qty")
  ).length;

  const qty = rows.reduce((sum, r) => sum + rowNumber(r, ".put-qty"), 0);

  if ($("putUsed")) $("putUsed").textContent = `${used} / ${rows.length || 25}`;
  if ($("putQty")) $("putQty").textContent = qty;
}

function updateCycleStats() {
  const rows = [...document.querySelectorAll("#cycleBody tr")];

  let used = 0;
  let done = 0;
  let varianceLines = 0;
  const totals = {};

  rows.forEach((row) => {
    const item = rowValue(row, ".cycle-item");
    const system = rowNumber(row, ".cycle-system");
    const counted = rowNumber(row, ".cycle-counted");
    const variance = counted - system;

    const varianceCell = row.querySelector(".cycle-variance");
    if (varianceCell) varianceCell.textContent = variance;

    if (item || system || counted) used++;
    if (row.querySelector(".cycle-done")?.checked) done++;
    if (variance !== 0 && (item || system || counted)) varianceLines++;

    if (item) {
      totals[item] ||= { system: 0, counted: 0 };
      totals[item].system += system;
      totals[item].counted += counted;
    }
  });

  if ($("cycleRows")) $("cycleRows").textContent = used;
  if ($("cycleDone")) $("cycleDone").textContent = done;
  if ($("cycleVariance")) $("cycleVariance").textContent = varianceLines;

  const body = $("cycleSummaryBody");
  if (!body) return;

  body.innerHTML = "";

  Object.entries(totals).forEach(([item, t]) => {
    const variance = t.counted - t.system;

    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${escapeHtml(item)}</td>
        <td>${t.system}</td>
        <td>${t.counted}</td>
        <td>${variance}</td>
        <td>${variance === 0 ? '<span class="badge ok">Balanced</span>' : '<span class="badge bad">Variance</span>'}</td>
      </tr>
    `
    );
  });
}

function updatePickingStats() {
  const rows = [...document.querySelectorAll("#pickingBody tr")];

  let used = 0;
  let qty = 0;
  let issues = 0;
  const totals = {};

  rows.forEach((row) => {
    const item = rowValue(row, ".pick-item");
    const required = rowNumber(row, ".pick-required");
    const picked = rowNumber(row, ".pick-picked");
    const status = rowValue(row, ".pick-status");
    const remaining = required - picked;

    const remainingCell = row.querySelector(".pick-remaining");
    if (remainingCell) remainingCell.textContent = remaining;

    if (item || required || picked || rowValue(row, ".pick-slot")) used++;
    qty += picked;

    if (["Short", "Damaged", "Wrong Slot", "Partial", "Overpicked"].includes(status)) issues++;

    if (item) {
      totals[item] ||= { required: 0, picked: 0 };
      totals[item].required += required;
      totals[item].picked += picked;
    }
  });

  if ($("pickRows")) $("pickRows").textContent = used;
  if ($("pickQty")) $("pickQty").textContent = qty;
  if ($("pickIssues")) $("pickIssues").textContent = issues;

  const body = $("pickSummaryBody");
  if (!body) return;

  body.innerHTML = "";

  Object.entries(totals).forEach(([item, t]) => {
    const remaining = t.required - t.picked;

    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${escapeHtml(item)}</td>
        <td>${t.required}</td>
        <td>${t.picked}</td>
        <td>${remaining}</td>
        <td>${remaining <= 0 ? '<span class="badge ok">Complete</span>' : '<span class="badge warn">Needs More</span>'}</td>
      </tr>
    `
    );
  });
}

/* ---------------------------
   EMPLOYEES
---------------------------- */

async function addEmployee() {
  const name = $("employeeName")?.value.trim();
  const role = isRoleOwner() ? $("employeeRole")?.value : "Worker";

  if (!name) return toast("Enter employee name.");

  if (state.isDemoMode) {
    state.employees.unshift({
      id: createLocalId("emp"),
      name,
      role,
      active: true,
      createdAt: new Date().toISOString(),
      createdBy: state.user?.uid || "",
      createdByEmail: state.user?.email || ""
    });

    if ($("employeeName")) $("employeeName").value = "";

    persistDemoState();
    renderEmployees();
    populateEmployeeDropdowns();
    toast("Employee added.");
    return;
  }

  try {
    const entry = {
      name,
      role,
      active: true,
      createdAt: new Date().toISOString(),
      createdBy: state.user?.uid || "",
      createdByEmail: state.user?.email || ""
    };

    const ref = await db.collection(COLLECTIONS.employees).add(entry);

    state.employees.unshift({ id: ref.id, ...entry });

    if ($("employeeName")) $("employeeName").value = "";

    renderEmployees();
    populateEmployeeDropdowns();

    toast("Employee added.");
  } catch (err) {
    console.error("Add employee failed:", err);
    toast("Add failed: " + err.message);
  }
}

async function toggleEmployee(id, active) {
  if (state.isDemoMode) {
    const emp = state.employees.find((employee) => employee.id === id);
    if (!emp) return;

    emp.active = active;
    persistDemoState();
    renderEmployees();
    populateEmployeeDropdowns();
    toast(active ? "Employee activated." : "Employee deactivated.");
    return;
  }

  try {
    await db.collection(COLLECTIONS.employees).doc(id).update({ active });

    const emp = state.employees.find((e) => e.id === id);
    if (emp) emp.active = active;

    renderEmployees();
    populateEmployeeDropdowns();

    toast(active ? "Employee activated." : "Employee deactivated.");
  } catch (err) {
    console.error("Toggle employee failed:", err);
    toast("Update failed: " + err.message);
  }
}

window.toggleEmployee = toggleEmployee;

function renderEmployees() {
  const body = $("employeeBody");
  if (!body) return;

  body.innerHTML = "";

  state.employees.forEach((emp) => {
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${escapeHtml(emp.name)}</td>
        <td>${escapeHtml(emp.role)}</td>
        <td>${emp.active ? '<span class="badge ok">Active</span>' : '<span class="badge bad">Inactive</span>'}</td>
        <td>
          <button onclick="toggleEmployee('${emp.id}', ${!emp.active})">
            ${emp.active ? "Deactivate" : "Activate"}
          </button>
        </td>
      </tr>
    `
    );
  });
}

function populateEmployeeDropdowns() {
  const employees = state.employees.filter((e) => e.active);

  const workerOptions = $("workerOptions");
  if (workerOptions) {
    workerOptions.innerHTML = "";
    employees.forEach((emp) => {
      workerOptions.insertAdjacentHTML("beforeend", `<option value="${escapeHtml(emp.name)}"></option>`);
    });
  }

  [
    "cycleWorker",
    "cycleTimerEmployee",
    "pickWorker",
    "prodFilterEmployee",
    "creationEmployee",
    "varianceEmployee",
    "holdEmployee"
  ].forEach((id) => {
    const select = $(id);
    if (!select) return;

    const current = select.value;

    select.innerHTML = '<option value="">Select worker</option>';

    employees.forEach((emp) => {
      select.insertAdjacentHTML(
        "beforeend",
        `<option value="${escapeHtml(emp.name)}">${escapeHtml(emp.name)}</option>`
      );
    });

    select.value = current;
  });
}

/* ---------------------------
   SAVE / COLLECT
---------------------------- */

function currentBranchId() {
  const email = currentOwnerEmail();
  return sanitizeDailyDocPart(email || "demo_branch") || "unknown_branch";
}

function currentOwnerEmail() {
  return String(state.user?.email || auth?.currentUser?.email || "").trim().toLowerCase();
}

function tenantDocumentFields() {
  const ownerEmail = currentOwnerEmail();
  return {
    ownerEmail,
    tenantKey: currentBranchId(),
    branchId: currentBranchId(),
    companyId: "warehouse-ops"
  };
}

function sanitizeDailyDocPart(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function putawayWorkDate() {
  // Always use the current local work date at submission, not a stale draft date.
  return todayValue();
}

function parseDateValue(value) {
  if (!value) return null;
  if (typeof value === "object" && typeof value.toDate === "function") return value.toDate();
  if (typeof value === "object" && Number.isFinite(value.seconds)) return new Date(value.seconds * 1000);
  if (value instanceof Date) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatSubmittedTime(value) {
  const date = parseDateValue(value);
  if (!date || Number.isNaN(date.getTime())) return "";
  return PUTAWAY_ET_TIME_FORMAT.format(date);
}

function putawayDailyDocId(branchId, employeeName, workDate, putawayNumber = "") {
  const sheetPart = sanitizeDailyDocPart(putawayNumber);
  return [branchId, sanitizeDailyDocPart(employeeName) || "unknown_employee", workDate, sheetPart]
    .filter(Boolean)
    .join("_");
}

function putawayLineSubmissionDocId(branchId, employeeName, workDate, submittedAt, putawayNumber = "") {
  const submittedKey = String(submittedAt || new Date().toISOString())
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "");
  const randomKey = Math.random().toString(36).slice(2, 8);
  return [putawayDailyDocId(branchId, employeeName, workDate, putawayNumber), submittedKey, randomKey].join("_");
}

function putawaySubmissionDocId(branchId, employeeName, workDate, putawayNumber, submittedAt, clientSubmissionId = "") {
  const submittedKey = String(submittedAt || new Date().toISOString())
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "");
  const clientKey = sanitizeDailyDocPart(clientSubmissionId) || Math.random().toString(36).slice(2, 10);
  return [
    "put",
    sanitizeDailyDocPart(branchId) || "branch",
    sanitizeDailyDocPart(employeeName) || "employee",
    workDate,
    sanitizeDailyDocPart(putawayNumber) || "sheet",
    submittedKey,
    clientKey
  ].join("_");
}

function isPermissionDeniedError(err) {
  const code = String(err?.code || "").toLowerCase();
  const message = String(err?.message || "").toLowerCase();
  return code.includes("permission-denied") || message.includes("permission") || message.includes("insufficient permissions");
}

// Resolve original per-line submission before inherited daily dates.
// Missing fields must NEVER become today's date. Future timestamps need review.
function putawayOriginalStamp(line = {}, record = {}) {
  return line.submittedAt || line.createdAt || line.timestamp || record.submittedAt || record.createdAt || "";
}
function resolvePutawayDate(line = {}, record = {}) {
  const stamp = putawayOriginalStamp(line, record);
  const timestamp = parseDateValue(stamp);
  if (timestamp && timestamp.getTime() > Date.now()) return "";
  const date = [
    line.submittedAt, line.createdAt, line.timestamp,
    line.workDate, line.completedDate, line.date, line.submittedDate,
    record.submittedAt, record.createdAt, record.workDate, record.completedDate, record.date, record.submittedDate
  ].map(normalizeLeaderboardDate).find(Boolean) || "";
  return date && date <= todayValue() ? date : "";
}
function normalizePutawayLine(line = {}, index = 0, record = {}) {
  const submittedAt = putawayOriginalStamp(line, record);
  const workDate = resolvePutawayDate(line, record);

  const employeeName = normalizeEmployeeName(line.employeeName || line.worker || record.employeeName || record.worker || record.employee);
  const branchId = line.branchId || record.branchId || record.tenantKey || currentBranchId();
  return {
    line: Number(line.line || line.lineNumber || index + 1),
    employeeName,
    worker: employeeName,
    itemNumber: String(line.itemNumber ?? line.item ?? line.sku ?? "").trim(),
    quantity: Number(line.quantity ?? line.qty ?? 0),
    binLocation: String(line.binLocation ?? line.location ?? line.bin ?? line.slot ?? "").trim(),
    submittedDate: workDate,
    workDate,
    submittedAt,
    submittedTime: formatSubmittedTime(submittedAt) || line.submittedTime || "",
    branchId,
    tenantKey: line.tenantKey || record.tenantKey || branchId,
    companyId: line.companyId || record.companyId || "warehouse-ops",
    ownerEmail: line.ownerEmail || record.ownerEmail || currentOwnerEmail(),
    putawayNumber: String(line.putawayNumber ?? line.sheetNumber ?? record.putawayNumber ?? record.sheetNumber ?? "").trim(),
    sheetNumber: String(line.sheetNumber ?? line.putawayNumber ?? record.sheetNumber ?? record.putawayNumber ?? "").trim(),
    status: String(line.status ?? record.status ?? "Completed").trim() || "Completed",
    active: line.active === false ? false : true,
    deletedAt: line.deletedAt || "",
    deletedBy: line.deletedBy || "",
    deletedByEmail: line.deletedByEmail || "",
    notes: String(line.notes ?? line.details ?? line.note ?? "").trim()
  };
}

function normalizePutawayRecord(record = {}) {
  const employeeName = normalizeEmployeeName(record.employeeName || record.worker || record.employee);
  const workDate =
    normalizeLeaderboardDate(record.workDate) ||
    normalizeLeaderboardDate(record.date) ||
    normalizeLeaderboardDate(record.submittedDate) ||
    normalizeLeaderboardDate(record.completedDate) ||
    normalizeLeaderboardDate(record.createdAt) ||
    "";
  const branchId = record.branchId || record.tenantKey || currentBranchId();
  const sourceLines = Array.isArray(record.lines) && record.lines.length
    ? record.lines
    : (record.itemNumber || record.item || record.sku)
      ? [{
          line: record.line || 1,
          itemNumber: record.itemNumber || record.item || record.sku,
          quantity: record.quantity ?? record.qty ?? 0,
          binLocation: record.binLocation || record.location || "",
          notes: record.notes || ""
        }]
      : [];
  const lines = sourceLines.map((line, index) => normalizePutawayLine(line, index, record));
  const totalQty = lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);

  return {
    ...record,
    id: record.id || putawayDailyDocId(branchId, employeeName, workDate, record.putawayNumber || record.sheetNumber || ""),
    branchId,
    employeeName,
    worker: employeeName,
    putawayNumber: String(record.putawayNumber || record.sheetNumber || "").trim(),
    sheetNumber: String(record.sheetNumber || record.putawayNumber || "").trim(),
    status: String(record.status || "Completed").trim() || "Completed",
    workDate,
    date: workDate,
    lines,
    totalLines: Number(record.totalLines ?? record.lineCount ?? lines.length),
    lineCount: Number(record.totalLines ?? record.lineCount ?? lines.length),
    totalQty: Number(record.totalQty ?? totalQty),
    createdAt: record.createdAt || record.submittedAt || "",
    updatedAt: record.updatedAt || record.createdAt || record.submittedAt || ""
  };
}

function putawayRecordTotals(lines) {
  const activeLines = (lines || []).filter((line) => line.active !== false);
  return {
    totalLines: activeLines.length,
    lineCount: activeLines.length,
    totalQty: activeLines.reduce((sum, line) => sum + Number(line.quantity ?? line.qty ?? 0), 0)
  };
}

function normalizePutawayLineForSave(line, index) {
  const submittedAt = line.submittedAt || "";
  const submittedDate = resolvePutawayDate(line);
  const employeeName = normalizeEmployeeName(line.employeeName || line.worker);
  const branchId = line.branchId || currentBranchId();
  return {
    line: index + 1,
    employeeName,
    worker: employeeName,
    itemNumber: String(line.itemNumber || "").trim(),
    quantity: Number(line.quantity || 0),
    binLocation: String(line.binLocation || "").trim(),
    submittedDate,
    workDate: submittedDate,
    submittedAt,
    submittedTime: line.submittedTime || formatSubmittedTime(submittedAt),
    branchId,
    tenantKey: line.tenantKey || branchId,
    companyId: line.companyId || "warehouse-ops",
    ownerEmail: line.ownerEmail || currentOwnerEmail(),
    putawayNumber: String(line.putawayNumber || line.sheetNumber || "").trim(),
    sheetNumber: String(line.sheetNumber || line.putawayNumber || "").trim(),
    status: String(line.status || "Completed").trim() || "Completed",
    active: line.active === false ? false : true,
    deletedAt: line.deletedAt || "",
    deletedBy: line.deletedBy || "",
    deletedByEmail: line.deletedByEmail || "",
    notes: String(line.notes || "").trim()
  };
}

function upsertPutawayLogInState(record) {
  const normalized = normalizePutawayRecord(record);
  const next = state.putawayLogs.filter((log) => String(log.id) !== String(normalized.id));
  state.putawayLogs = sortByCreatedAtDesc([normalized, ...next]);
  return normalized;
}

function buildSubmittedPutawayLine(rawLine, context = {}) {
  const submittedAt = context.submittedAt || new Date().toISOString();
  const branchId = context.branchId || currentBranchId();
  const employeeName = normalizeEmployeeName(context.employeeName || rawLine.employeeName || rawLine.worker);
  const workDate = context.workDate || normalizeLeaderboardDate(submittedAt) || todayValue();
  return {
    employeeName,
    worker: employeeName,
    itemNumber: String(rawLine.item || rawLine.itemNumber || "").trim(),
    quantity: Number(rawLine.qty ?? rawLine.quantity ?? 0),
    binLocation: String(rawLine.location || rawLine.binLocation || "").trim(),
    putawayNumber: String(context.putawayNumber || context.sheetNumber || "").trim(),
    sheetNumber: String(context.sheetNumber || context.putawayNumber || "").trim(),
    status: String(context.status || "Completed").trim() || "Completed",
    submittedDate: workDate,
    workDate,
    submittedAt,
    submittedTime: formatSubmittedTime(submittedAt),
    branchId,
    tenantKey: context.tenantKey || branchId,
    companyId: context.companyId || "warehouse-ops",
    ownerEmail: context.ownerEmail || currentOwnerEmail(),
    notes: String(rawLine.notes || "").trim()
  };
}

function buildPutawayDocumentFromLines({ id, branchId, employeeName, workDate, lines, createdAt }) {
  const normalizedLines = lines.map((entry, index) => normalizePutawayLineForSave(entry, index));
  const latestLine = normalizedLines[normalizedLines.length - 1] || {};
  return {
    ...tenantDocumentFields(),
    id,
    branchId,
    employeeName,
    worker: employeeName,
    putawayNumber: latestLine.putawayNumber || "",
    sheetNumber: latestLine.sheetNumber || latestLine.putawayNumber || "",
    status: latestLine.status || "Completed",
    workDate,
    date: workDate,
    lines: normalizedLines,
    ...putawayRecordTotals(normalizedLines),
    createdAt: createdAt || latestLine.submittedAt || new Date().toISOString(),
    updatedAt: latestLine.submittedAt || new Date().toISOString(),
    submittedAt: latestLine.submittedAt || "",
    submittedDate: workDate,
    submittedTime: latestLine.submittedTime || "",
    createdBy: state.user?.uid || "",
    createdByEmail: state.user?.email || "",
    updatedBy: state.user?.uid || "",
    updatedByEmail: state.user?.email || ""
  };
}

async function savePutawayCreateOnlyFallback({ branchId, employeeName, workDate, line }) {
  const id = putawayLineSubmissionDocId(branchId, employeeName, workDate, line.submittedAt, line.putawayNumber || line.sheetNumber || "");
  const doc = buildPutawayDocumentFromLines({
    id,
    branchId,
    employeeName,
    workDate,
    lines: [line],
    createdAt: line.submittedAt
  });

  await db.collection(COLLECTIONS.putaway).doc(id).set(doc);
  return doc;
}

function collectPutawayLines() {
  return [...document.querySelectorAll("#putawayBody tr")]
    .map((row, idx) => ({
      line: idx + 1,
      item: rowValue(row, ".put-item"),
      qty: rowNumber(row, ".put-qty"),
      location: rowValue(row, ".put-location"),
      notes: rowValue(row, ".put-notes")
    }))
    .filter((x) => x.item || x.qty || x.location || x.notes);
}

function confirmClearPutawayForm() {
  const hasCurrentData = hasPutawayDraftData();
  const hasSavedDraft = hasPutawayDraftData(readJson(PUTAWAY_DRAFT_KEY, {}));

  if ((hasCurrentData || hasSavedDraft) && !confirm("Clear the current Put Away draft? Unsaved entries will be removed.")) {
    return;
  }

  clearPutawayDraft();
  clearRows("putawayBody");
}

function resetPutawayLineAfterSubmit() {
  putawayDraftRows().forEach((row) => {
    [".put-item", ".put-qty", ".put-location", ".put-notes"].forEach((selector) => {
      const input = row.querySelector(selector);
      if (input) input.value = "";
    });
  });

  if ($("putWorker")) $("putWorker").value = "";
  if ($("putDate")) $("putDate").value = todayValue();
  if ($("putSheetNumber")) $("putSheetNumber").value = "1";
  if ($("putStatus")) $("putStatus").value = "Completed";
  updatePutawayStats();
  clearPutawayDraft();
  $("putWorker")?.focus();
}

async function savePutaway() {
  flushPutawayDraftSave({ force: true, statusMessage: "All changes saved" });
  const employeeName = $("putWorker")?.value.trim() || "";
  const putawayNumber = "1";
  const status = $("putStatus")?.value || "Completed";
  const rawLines = collectPutawayLines();
  const saveButton = $("savePutawayBtn");

  if (!employeeName) {
    $("putWorker")?.focus();
    return toast("Enter the employee name before submitting putaway.");
  }

  if (!putawayNumber) {
    $("putSheetNumber")?.focus();
    return toast("Enter the Putaway or sheet number before submitting.");
  }

  if (!rawLines.length) return toast("Enter at least one putaway line before submitting.");

  const invalidLine = rawLines.find((line) => !line.item || !Number.isFinite(Number(line.qty)) || Number(line.qty) < 0);
  if (invalidLine) {
    if (!invalidLine.item) return toast(`Line ${invalidLine.line} requires an item number.`);
    return toast(`Line ${invalidLine.line} requires a valid non-negative quantity.`);
  }

  if (putawaySubmissionInProgress) {
    return toast("Putaway save already in progress.");
  }

  putawaySubmissionInProgress = true;
  if (saveButton) saveButton.disabled = true;

  const branchId = currentBranchId();
  const workDate = putawayWorkDate();
  if ($("putDate")) $("putDate").value = workDate;
  const submittedAt = new Date().toISOString();
  const clientSubmissionId = globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const lines = rawLines.map((line) =>
    buildSubmittedPutawayLine(line, {
      ...tenantDocumentFields(),
      branchId,
      employeeName,
      workDate,
      putawayNumber,
      sheetNumber: putawayNumber,
      status,
      submittedAt
    })
  );
  const docId = putawaySubmissionDocId(branchId, employeeName, workDate, putawayNumber, submittedAt, clientSubmissionId);
  const doc = buildPutawayDocumentFromLines({
    id: docId,
    branchId,
    employeeName,
    workDate,
    lines,
    createdAt: submittedAt
  });
  doc.clientSubmissionId = clientSubmissionId;
  doc.submissionType = "groupedPutaway";
  doc.workerUid = state.user?.uid || "";
  doc.workerEmail = state.user?.email || "";

  if (state.isDemoMode) {
    upsertPutawayLogInState(doc);
    persistDemoState();
    renderLogs();
    renderHistory();
    renderItemHistory();
    renderLeaderboard();
    resetPutawayLineAfterSubmit();
    putawaySubmissionInProgress = false;
    if (saveButton) saveButton.disabled = false;
    toast(`${doc.totalLines} putaway line${doc.totalLines === 1 ? "" : "s"} saved.`);
    return;
  }

  try {
    await db.collection(COLLECTIONS.putaway).doc(docId).set(doc);
    upsertPutawayLogInState(doc);

    renderLogs();
    renderHistory();
    renderItemHistory();
    renderLeaderboard();
    resetPutawayLineAfterSubmit();

    toast(`${doc.totalLines} putaway line${doc.totalLines === 1 ? "" : "s"} saved.`);
  } catch (err) {
    console.error("Put away save failed:", err);
    toast("Save failed: " + err.message);
  } finally {
    putawaySubmissionInProgress = false;
    if (saveButton) saveButton.disabled = false;
  }
}

function collectCycleLines() {
  return [...document.querySelectorAll("#cycleBody tr")]
    .map((row, idx) => ({
      line: idx + 1,
      item: rowValue(row, ".cycle-item"),
      description: rowValue(row, ".cycle-desc"),
      location: rowValue(row, ".cycle-location"),
      systemQty: rowNumber(row, ".cycle-system"),
      countedQty: rowNumber(row, ".cycle-counted"),
      variance: rowNumber(row, ".cycle-counted") - rowNumber(row, ".cycle-system"),
      reason: rowValue(row, ".cycle-reason"),
      done: row.querySelector(".cycle-done")?.checked || false,
      itemStartedAt: row.dataset.itemStartedAt || null,
      itemFinishedAt: row.dataset.itemFinishedAt || null,
      itemMinutes: row.dataset.itemMinutes ? Number(row.dataset.itemMinutes) : null,
      itemDelayReason: rowValue(row, ".cycle-item-delay") || "Normal",
      itemDelayNotes: rowValue(row, ".cycle-item-delay-notes") || ""
    }))
    .filter((x) => x.item || x.location || x.systemQty || x.countedQty);
}

async function saveCycle() {
  updateCycleStats();

  const lines = collectCycleLines();

  if (!lines.length) return toast("Enter at least one cycle count line.");

  if (state.isDemoMode) {
    const doc = {
      id: createLocalId("cycle"),
      counter: $("cycleWorker")?.value || "",
      date: $("cycleDate")?.value || "",
      countId: $("cycleId")?.value.trim() || "",
      lines,
      lineCount: lines.length,
      varianceLines: lines.filter((line) => line.variance !== 0).length,
      createdAt: new Date().toISOString(),
      createdBy: state.user?.uid || "",
      createdByEmail: state.user?.email || ""
    };

    state.cycleSessions = sortByCreatedAtDesc([{ ...doc }, ...state.cycleSessions]);
    appendDemoActivityEntries("cycleCount", doc, lines);
    persistDemoState();
    renderLogs();
    renderHistory();
    renderItemHistory();
    clearRows("cycleBody");
    toast("Cycle count saved.");
    return;
  }

  try {
    const doc = {
      counter: $("cycleWorker")?.value || "",
      date: $("cycleDate")?.value || "",
      countId: $("cycleId")?.value.trim() || "",
      lines,
      lineCount: lines.length,
      varianceLines: lines.filter((x) => x.variance !== 0).length,
      createdAt: new Date().toISOString(),
      createdBy: state.user?.uid || "",
      createdByEmail: state.user?.email || ""
    };

    const ref = await db.collection(COLLECTIONS.cycle).add(doc);
    await saveActivityLogs("cycleCount", doc, lines);

    state.cycleSessions.unshift({ id: ref.id, ...doc });

    await loadHistory();

    renderLogs();
    renderItemHistory();
    clearRows("cycleBody");

    toast("Cycle count saved.");
  } catch (err) {
    console.error("Cycle count save failed:", err);
    toast("Save failed: " + err.message);
  }
}

function collectPickingLines() {
  updatePickingStats();

  return [...document.querySelectorAll("#pickingBody tr")]
    .map((row, idx) => ({
      line: idx + 1,
      item: rowValue(row, ".pick-item"),
      description: rowValue(row, ".pick-desc"),
      slot: rowValue(row, ".pick-slot"),
      fromSlot: rowValue(row, ".pick-slot"),
      requiredQty: rowNumber(row, ".pick-required"),
      availableQty: rowNumber(row, ".pick-available"),
      pickedQty: rowNumber(row, ".pick-picked"),
      remainingQty: rowNumber(row, ".pick-required") - rowNumber(row, ".pick-picked"),
      status: rowValue(row, ".pick-status"),
      uom: rowValue(row, ".pick-uom"),
      notes: rowValue(row, ".pick-notes")
    }))
    .filter((x) => x.item || x.slot || x.requiredQty || x.pickedQty || x.description);
}

async function savePicking() {
  updatePickingStats();

  const lines = collectPickingLines();

  if (!lines.length) return toast("Enter at least one picking line.");

  if (state.isDemoMode) {
    const doc = {
      id: createLocalId("pick"),
      picker: $("pickWorker")?.value || "",
      date: $("pickDate")?.value || "",
      orderNumber: $("pickOrder")?.value.trim() || "",
      lines,
      lineCount: lines.length,
      totalPicked: lines.reduce((sum, line) => sum + Number(line.pickedQty || 0), 0),
      issueLines: lines.filter((line) =>
        ["Short", "Damaged", "Wrong Slot", "Partial", "Overpicked"].includes(line.status)
      ).length,
      createdAt: new Date().toISOString(),
      createdBy: state.user?.uid || "",
      createdByEmail: state.user?.email || ""
    };

    state.pickingSessions = sortByCreatedAtDesc([{ ...doc }, ...state.pickingSessions]);
    appendDemoActivityEntries("orderPicking", doc, lines);
    persistDemoState();
    renderLogs();
    renderHistory();
    renderItemHistory();
    clearRows("pickingBody");
    toast("Picking session saved.");
    return;
  }

  try {
    const doc = {
      picker: $("pickWorker")?.value || "",
      date: $("pickDate")?.value || "",
      orderNumber: $("pickOrder")?.value.trim() || "",
      lines,
      lineCount: lines.length,
      totalPicked: lines.reduce((s, x) => s + Number(x.pickedQty || 0), 0),
      issueLines: lines.filter((x) =>
        ["Short", "Damaged", "Wrong Slot", "Partial", "Overpicked"].includes(x.status)
      ).length,
      createdAt: new Date().toISOString(),
      createdBy: state.user?.uid || "",
      createdByEmail: state.user?.email || ""
    };

    const ref = await db.collection(COLLECTIONS.picking).add(doc);
    await saveActivityLogs("orderPicking", doc, lines);

    state.pickingSessions.unshift({ id: ref.id, ...doc });

    await loadHistory();

    renderLogs();
    renderItemHistory();
    clearRows("pickingBody");

    toast("Picking session saved.");
  } catch (err) {
    console.error("Picking save failed:", err);
    toast("Save failed: " + err.message);
  }
}

/* ---------------------------
   LEADERBOARD
---------------------------- */

function normalizeLeaderboardDate(value) {
  return localDateKey(value);
}

function getRecordDate(record) {
  return (
    normalizeLeaderboardDate(record?.workDate) ||
    normalizeLeaderboardDate(record?.completedDate) ||
    normalizeLeaderboardDate(record?.date) ||
    normalizeLeaderboardDate(record?.timestamp) ||
    normalizeLeaderboardDate(record?.createdAt) ||
    normalizeLeaderboardDate(record?.savedAt)
  );
}

function getRecordsByDateRange(records, startDate, endDate, options = {}) {
  const start = normalizeLeaderboardDate(startDate);
  const end = normalizeLeaderboardDate(endDate);
  const includeUndated = Boolean(options.includeUndated || (!start && !end));

  return [...(records || [])].filter((record) => {
    const recordDate = getRecordDate(record);
    if (!recordDate) return includeUndated;
    if (start && recordDate < start) return false;
    if (end && recordDate > end) return false;
    return true;
  });
}

function getPutawayLineDate(line, record) {
  return resolvePutawayDate(line, record);
}

function getPutawayRecordsByDateRange(records, startDate, endDate, options = {}) {
  const start = normalizeLeaderboardDate(startDate);
  const end = normalizeLeaderboardDate(endDate);
  const includeUndated = Boolean(options.includeUndated);
  // Reconcile directly from the SAME normalized daily groups used by Put Away History.
  // Do not use the Employees roster and do not change stored record dates.
  return buildPutawayDailyGroups(records).flatMap((group) => {
    const matchingLines = (group.lines || []).filter((line) => {
      if (line.active === false) return false;
      const date = getPutawayLineDate(line, group);
      if (!date) return includeUndated;
      if (start && date < start) return false;
      if (end && date > end) return false;
      return true;
    });
    return matchingLines.length ? [{
      ...group,
      id: group.key,
      employeeName: group.employeeName,
      workDate: group.workDate,
      lines: matchingLines,
      totalLines: matchingLines.length,
      totalQty: matchingLines.reduce((sum, line) => sum + numericValue(line.quantity ?? line.qty), 0)
    }] : [];
  });
}

function leaderboardDateAudit(records, start, end) {
  const namesAll = new Map();
  const namesInRange = new Set();
  let undated = 0;
  let dated = 0;
  buildPutawayDailyGroups(records).forEach(group => {
    (group.lines || []).forEach(line => {
      if (line.active === false) return;
      const name = normalizeEmployeeName(line.employeeName || group.employeeName);
      const key = name.toLocaleLowerCase();
      const date = getPutawayLineDate(line, group);
      if (!date) { undated++; return; }
      dated++;
      const row = namesAll.get(key) || {name, dates:new Set()};
      row.dates.add(date);
      namesAll.set(key,row);
      if ((!start || date >= start) && (!end || date <= end)) namesInRange.add(key);
    });
  });
  const otherDates = [...namesAll.entries()].filter(([key]) => !namesInRange.has(key))
    .map(([,row]) => ({name:row.name,dates:[...row.dates].sort()}))
    .sort((a,b)=>a.name.localeCompare(b.name));
  return {dated,undated,otherDates};
}

function normalizeEmployeeName(value) {
  const name = String(value || "").trim();
  return name || "Unknown";
}

function getRecordEmployee(record, fields) {
  const keys = fields?.length ? fields : ["worker", "counter", "picker", "employee"];
  for (const key of keys) {
    if (record?.[key]) return normalizeEmployeeName(record[key]);
  }
  return normalizeEmployeeName(record?.createdByEmail || record?.createdBy);
}

function groupRecordsByEmployee(records, fields) {
  return (records || []).reduce((groups, record) => {
    const employee = getRecordEmployee(record, fields);
    groups[employee] ||= [];
    groups[employee].push(record);
    return groups;
  }, {});
}

function numericValue(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizedLineCount(record) {
  const savedCount = numericValue(record?.totalLines ?? record?.lineCount, NaN);
  if (Number.isFinite(savedCount) && savedCount >= 0) return savedCount;
  return Array.isArray(record?.lines) ? record.lines.length : 0;
}

function distinctWorkDays(records) {
  const dates = new Set((records || []).map(getRecordDate).filter(Boolean));
  return Math.max(dates.size, records?.length ? 1 : 0);
}

function lastActivityDate(records) {
  const dates = (records || []).map(getRecordDate).filter(Boolean).sort();
  return dates.length ? dates[dates.length - 1] : "Unknown";
}

function averagePerDay(total, records) {
  const days = distinctWorkDays(records);
  return days ? total / days : 0;
}

function sortLeaderboardRows(rows, primaryField) {
  return [...rows].sort((a, b) => {
    const scoreDiff = numericValue(b[primaryField]) - numericValue(a[primaryField]);
    if (scoreDiff !== 0) return scoreDiff;
    return String(a.employee || "").localeCompare(String(b.employee || ""));
  });
}

function calculatePutawayStats(records) {
  // Date-filtered putaway groups are already built from the same saved line
  // normalization that History uses. Count exactly those visible, active lines.
  const employeeGroups = new Map();
  (records || []).forEach((record) => {
    (record.lines || []).forEach((line) => {
      if (line.active === false) return;
      const employee = normalizeEmployeeName(line.employeeName || line.worker || record.employeeName || record.worker);
      const key = employee.toLocaleLowerCase();
      if (!employeeGroups.has(key)) {
        employeeGroups.set(key, { employee, totalLines: 0, tickets: new Set(), byDate: new Map() });
      }
      const group = employeeGroups.get(key);
      const date = getPutawayLineDate(line, record);
      // A blank date is not counted in a dated ranking.
      if (!date) return;
      group.totalLines++;
      const recordId = String(line.sourceRecordId || record.id || "").trim();
      if (recordId) group.tickets.add(recordId);
      group.byDate.set(date, (group.byDate.get(date) || 0) + 1);
    });
  });
  return sortLeaderboardRows([...employeeGroups.values()].map(group => {
    const days = [...group.byDate.entries()].sort(([a],[b])=>a.localeCompare(b));
    return {
      employee:group.employee,
      totalLines:group.totalLines,
      totalTickets:group.tickets.size,
      daysWorked:days.length,
      dailyBreakdown:days.map(([date,count])=>`${date}: ${count}`).join(" | "),
      averageLinesPerDay:days.length ? group.totalLines / days.length : 0,
      lastActivityDate:days.at(-1)?.[0] || "Unknown"
    };
  }), "totalLines");
}

function cycleCompletedCount(record) {
  const lines = Array.isArray(record?.lines) ? record.lines : [];
  const doneLines = lines.filter((line) => line.done === true || String(line.status || "").toLowerCase() === "done").length;
  if (doneLines) return doneLines;
  return normalizedLineCount(record);
}

function cycleVarianceCount(record) {
  const saved = numericValue(record?.varianceItems ?? record?.varianceLines, NaN);
  if (Number.isFinite(saved) && saved >= 0) return saved;

  const lines = Array.isArray(record?.lines) ? record.lines : [];
  return lines.filter((line) => numericValue(line.variance) !== 0).length;
}

function calculateCycleCountStats(records) {
  const groups = groupRecordsByEmployee(records, ["counter", "worker", "employee"]);

  return sortLeaderboardRows(
    Object.entries(groups).map(([employee, employeeRecords]) => {
      const totalCounts = employeeRecords.reduce((sum, record) => sum + cycleCompletedCount(record), 0);
      const varianceItems = employeeRecords.reduce((sum, record) => sum + cycleVarianceCount(record), 0);
      const accuracyPercentage = totalCounts ? Math.max(0, Math.min(100, ((totalCounts - varianceItems) / totalCounts) * 100)) : null;
      return {
        employee,
        totalCounts,
        varianceItems,
        accuracyPercentage,
        averageCountsPerDay: averagePerDay(totalCounts, employeeRecords),
        lastActivityDate: lastActivityDate(employeeRecords)
      };
    }),
    "totalCounts"
  );
}

function transferOrderKey(record) {
  return String(record?.orderNumber || record?.transferNumber || record?.transferOrder || record?.id || "").trim();
}

function calculateTransferStats(records) {
  const groups = groupRecordsByEmployee(records, ["picker", "worker", "employee"]);

  return sortLeaderboardRows(
    Object.entries(groups).map(([employee, employeeRecords]) => {
      const totalTransferLines = employeeRecords.reduce((sum, record) => sum + normalizedLineCount(record), 0);
      const orderKeys = new Set();
      let missingOrderKeys = 0;

      employeeRecords.forEach((record) => {
        const key = transferOrderKey(record);
        if (key) orderKeys.add(key);
        else missingOrderKeys += 1;
      });

      return {
        employee,
        totalTransferLines,
        totalTransferOrders: orderKeys.size + missingOrderKeys,
        averageTransferLinesPerDay: averagePerDay(totalTransferLines, employeeRecords),
        lastActivityDate: lastActivityDate(employeeRecords)
      };
    }),
    "totalTransferLines"
  );
}

function calculateOverallLeaderboard(putawayRows, cycleRows, transferRows) {
  const byEmployee = {};

  putawayRows.forEach((row) => {
    byEmployee[row.employee] ||= { employee: row.employee, putawayLines: 0, cycleCounts: 0, transferLines: 0, totalScore: 0 };
    byEmployee[row.employee].putawayLines += numericValue(row.totalLines);
  });

  cycleRows.forEach((row) => {
    byEmployee[row.employee] ||= { employee: row.employee, putawayLines: 0, cycleCounts: 0, transferLines: 0, totalScore: 0 };
    byEmployee[row.employee].cycleCounts += numericValue(row.totalCounts);
  });

  transferRows.forEach((row) => {
    byEmployee[row.employee] ||= { employee: row.employee, putawayLines: 0, cycleCounts: 0, transferLines: 0, totalScore: 0 };
    byEmployee[row.employee].transferLines += numericValue(row.totalTransferLines);
  });

  Object.values(byEmployee).forEach((row) => {
    row.totalScore = row.putawayLines + row.cycleCounts + row.transferLines;
  });

  return sortLeaderboardRows(Object.values(byEmployee), "totalScore");
}

function getLeaderboardDateRange() {
  const allDates = state.leaderboard.allDates === true;
  // Empty date controls are not treated as all-time unless All Dates was clicked.
  const today = todayValue();
  const start = allDates ? "" : ($("leaderboardStartDate")?.value || today);
  const end = allDates ? "" : ($("leaderboardEndDate")?.value || start);
  return {
    preset:allDates ? "all" : "range", start, end, includeUndated:false,
    invalid:Boolean(start && end && start > end),
    label:allDates ? "All saved dates" : start === end ? start : `${start} – ${end}`
  };
}

function syncLeaderboardDateControls() {
  const start = $("leaderboardStartDate");
  const end = $("leaderboardEndDate");
  if (start && end && state.leaderboard.allDates !== true) {
    if (!start.value) start.value = todayValue();
    if (!end.value) end.value = start.value;
  }
  renderLeaderboard();
}

function switchLeaderboardView(view) {
  state.leaderboard.activeView = view || "putaway";
  document.querySelectorAll(".leaderboard-tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.leaderboardView === state.leaderboard.activeView);
  });
  renderLeaderboard();
}

function getLeaderboardSourceRecords(range) {
  return {
    putaway: getPutawayRecordsByDateRange(state.putawayLogs, range.start, range.end, { includeUndated: range.includeUndated }),
    cycle: getRecordsByDateRange(state.cycleSessions, range.start, range.end, { includeUndated: range.includeUndated }),
    transfer: getRecordsByDateRange(state.pickingSessions, range.start, range.end, { includeUndated: range.includeUndated })
  };
}

function buildLeaderboardRows(range) {
  const records = getLeaderboardSourceRecords(range);
  const putawayRows = calculatePutawayStats(records.putaway);
  const cycleRows = calculateCycleCountStats(records.cycle);
  const transferRows = calculateTransferStats(records.transfer);

  const view = state.leaderboard.activeView || "putaway";
  const rowsByView = {
    putaway: putawayRows,
    cycle: cycleRows,
    transfer: transferRows,
    overall: calculateOverallLeaderboard(putawayRows, cycleRows, transferRows)
  };

  const recordCounts = {
    putaway: records.putaway.length,
    cycle: records.cycle.length,
    transfer: records.transfer.length,
    overall: records.putaway.length + records.cycle.length + records.transfer.length
  };

  return { rows: rowsByView[view] || [], recordCount: recordCounts[view] || 0 };
}

function leaderboardColumns(view) {
  if (view === "cycle") {
    return [
      ["employee", "Employee"],
      ["totalCounts", "Counts Completed"],
      ["varianceItems", "Variance Items"],
      ["accuracyPercentage", "Accuracy"],
      ["averageCountsPerDay", "Avg Counts / Day"],
      ["lastActivityDate", "Last Activity"]
    ];
  }

  if (view === "transfer") {
    return [
      ["employee", "Employee"],
      ["totalTransferLines", "Transfer Lines"],
      ["totalTransferOrders", "Transfer Orders"],
      ["averageTransferLinesPerDay", "Avg Lines / Day"],
      ["lastActivityDate", "Last Activity"]
    ];
  }

  if (view === "overall") {
    return [
      ["employee", "Employee"],
      ["totalScore", "Total Score"],
      ["putawayLines", "Putaway Lines"],
      ["cycleCounts", "Cycle Counts"],
      ["transferLines", "Transfer Lines"]
    ];
  }

  return [
    ["employee", "Employee"],
    ["totalLines", "Putaway Lines"],
    ["totalTickets", "Saved Submissions"],
    ["daysWorked", "Days Worked"],
    ["dailyBreakdown", "By Work Date"],
    ["averageLinesPerDay", "Avg Lines / Day"],
    ["lastActivityDate", "Last Activity"]
  ];
}

function formatLeaderboardValue(key, value) {
  if (value === null || value === undefined || value === "") return "-";
  if (key === "accuracyPercentage") return `${Number(value).toFixed(1)}%`;
  if (key.startsWith("average")) return Number(value).toFixed(1);
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(1);
  return String(value);
}

function renderLeaderboard() {
  // Hidden reports are refreshed when opened, not during putaway entry.
  const panel = $("leaderboardTab");
  if (panel && !panel.classList.contains("active")) return;
  const body = $("leaderboardTableBody");
  const head = $("leaderboardTableHead");
  if (!body || !head) return;

  const range = getLeaderboardDateRange();
  const view = state.leaderboard.activeView || "putaway";
  const search = $("leaderboardSearch")?.value.trim().toLowerCase() || "";
  const result = range.invalid ? {rows:[],recordCount:0} : buildLeaderboardRows(range);
  const audit = leaderboardDateAudit(state.putawayLogs || [], range.start, range.end);
  const rows = result.rows.filter((row) => !search || String(row.employee || "").toLowerCase().includes(search));
  const columns = leaderboardColumns(view);

  state.leaderboard.rows = rows;
  state.leaderboard.recordCount = result.recordCount;

  if ($("leaderboardEmployeeCount")) $("leaderboardEmployeeCount").textContent = rows.length;
  if ($("leaderboardRecordCount")) $("leaderboardRecordCount").textContent = result.recordCount;
  if ($("leaderboardRangeLabel")) $("leaderboardRangeLabel").textContent = range.label;
  if ($("leaderboardSelectedRange")) $("leaderboardSelectedRange").textContent =
    range.preset === "all" ? "Viewing ALL saved work dates (not a daily ranking). Click Today for November 13." :
    "Totals use saved Put Away History work dates from " + range.label + ". The By Work Date column shows exactly which days were counted.";
  const auditText = $("leaderboardDateAudit");
  if (auditText) {
    const excluded = audit.otherDates.length
      ? audit.otherDates.slice(0, 25).map(x => x.name + " (" + x.dates[0] + (x.dates.length>1 ? "–" + x.dates.at(-1) : "") + ")").join(", ")
      : "None";
    auditText.textContent = range.invalid
      ? "Choose a start date that is not later than the end date."
      : audit.dated
        ? `${audit.otherDates.length} other employee name(s) appear in History but have lines dated outside the selected range: ${excluded}.${audit.otherDates.length > 25 ? " More available under All Dates." : ""} ${audit.undated ? audit.undated + " undated line(s) need date review and were not assigned to today." : ""}`
        : `No dated putaway lines are loaded. ${audit.undated} undated line(s) need date review.`;
  }
  const status = $("leaderboardLoadStatus");
  if (status) {
    const count = (state.putawayLogs || []).length;
    status.textContent = range.invalid
      ? "Start date must be before or equal to end date."
      : !count
        ? "No saved putaway history loaded. Refresh History or check account access."
        : result.recordCount
          ? `Found ${result.recordCount} matching daily group(s) from ${count} loaded putaway records. ${rows.length} name(s) displayed.`
          : `No saved lines found for the selected dates among ${count} loaded records. Try This Week or All Dates.`;
  }

  head.innerHTML = `
    <tr>
      <th>Rank</th>
      ${columns.map(([, label]) => `<th>${escapeHtml(label)}</th>`).join("")}
    </tr>
  `;

  body.innerHTML = "";

  if (!rows.length) {
    body.insertAdjacentHTML("beforeend", `<tr><td colspan="${columns.length + 1}">No saved employee putaway lines found for the selected dates. Try Refresh Saved History or search another date.</td></tr>`);
    return;
  }

  rows.forEach((row, index) => {
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${index + 1}</td>
        ${columns.map(([key]) => `<td>${escapeHtml(formatLeaderboardValue(key, row[key]))}</td>`).join("")}
      </tr>
    `
    );
  });
}

function exportLeaderboardCsv() {
  const view = state.leaderboard.activeView || "putaway";
  if (!state.leaderboard.rows.length) renderLeaderboard();
  if (!state.leaderboard.rows.length) return toast("No leaderboard data to export.");

  const columns = leaderboardColumns(view);
  const rows = state.leaderboard.rows.map((row, index) => {
    const out = { rank: index + 1 };
    columns.forEach(([key, label]) => {
      out[label] = formatLeaderboardValue(key, row[key]);
    });
    return out;
  });

  downloadCsv(rows, `leaderboard-${view}-${getLeaderboardDateRange().start}.csv`);
}

/* ---------------------------
   RENDER LOGS
---------------------------- */

function buildPutawayDailyGroups(records = state.putawayLogs) {
  const groupMap = new Map();
  (records || []).forEach(record => {
    if (record.active === false) return;
    const normalized = normalizePutawayRecord(record);
    const portions = new Map();
    normalized.lines.forEach((line, lineIndex) => {
      if (line.active === false) return;
      const date = line.workDate || "";
      const worker = line.employeeName || normalized.employeeName;
      const key = [normalized.branchId || currentBranchId(),
        normalizeEmployeeName(worker).toLowerCase(), date,
        String(normalized.putawayNumber || normalized.sheetNumber || "").toLowerCase()].join("|");
      const group = groupMap.get(key) || {
        key, branchId: normalized.branchId || currentBranchId(), employeeName: worker,
        putawayNumber: normalized.putawayNumber || "", sheetNumber: normalized.sheetNumber || "",
        status: normalized.status || "Completed", workDate: date,
        sourceRecords: [], lines: [], createdAt: normalized.createdAt, updatedAt: normalized.updatedAt
      };
      const entry = {...line, sourceRecordId: normalized.id, sourceLineIndex: lineIndex};
      group.lines.push(entry);
      groupMap.set(key, group);
      if (!portions.has(key)) portions.set(key, []);
      portions.get(key).push(entry);
    });
    portions.forEach((lines, key) => {
      groupMap.get(key).sourceRecords.push({...normalized, lines});
    });
  });
  return [...groupMap.values()].map(group => ({
    ...group, lines: sortPutawayLinesBySubmittedAt(group.lines),
    totalLines: group.lines.length,
    totalQty: group.lines.reduce((sum,line) => sum + Number(line.quantity || 0), 0)
  })).sort((a,b) => String(b.workDate).localeCompare(String(a.workDate)));
}

function putawayLineTimestamp(line = {}) {
  const raw = line.submittedAt || `${line.submittedDate || line.workDate || ""} ${line.submittedTime || ""}`.trim();
  const date = parseDateValue(raw);
  return date && !Number.isNaN(date.getTime()) ? date.getTime() : 0;
}

function sortPutawayLinesBySubmittedAt(lines = []) {
  return [...lines].sort((a, b) => putawayLineTimestamp(a) - putawayLineTimestamp(b));
}

function lastPutawaySubmittedAt(group = {}) {
  return sortPutawayLinesBySubmittedAt(group.lines || []).at(-1)?.submittedAt || group.updatedAt || "";
}

function formatGapMinutes(minutes) {
  if (minutes === null || minutes === undefined || Number.isNaN(Number(minutes))) return "-";
  const rounded = Math.round(Number(minutes));
  if (rounded < 1) return "<1 min";
  return `${rounded} min`;
}

function putawayLinesWithGaps(lines = []) {
  let previousTimestamp = null;
  return sortPutawayLinesBySubmittedAt(lines).map((line) => {
    const timestamp = putawayLineTimestamp(line);
    const gapMinutes = previousTimestamp && timestamp ? (timestamp - previousTimestamp) / 60000 : null;
    if (timestamp) previousTimestamp = timestamp;
    return {
      ...line,
      gapMinutes,
      possibleDowntime: Number(gapMinutes || 0) > 25
    };
  });
}

function readPutawayLogFilters() {
  state.putawayLogFilters = {
    employee: $("putawayLogEmployeeFilter")?.value.trim().toLowerCase() || "",
    start: $("putawayLogStartFilter")?.value || "",
    end: $("putawayLogEndFilter")?.value || ""
  };
  return state.putawayLogFilters;
}

function filterPutawayGroups(groups = []) {
  const filters = readPutawayLogFilters();
  return groups.filter((group) => {
    const worker = String(group.employeeName || "").toLowerCase();
    const date = group.workDate || "";
    if (filters.employee && !worker.includes(filters.employee)) return false;
    if (filters.start && (!date || date < filters.start)) return false;
    if (filters.end && (!date || date > filters.end)) return false;
    return true;
  });
}

function showTodayPutawayLogs() {
  const today = todayValue();
  if ($("putawayLogStartFilter")) $("putawayLogStartFilter").value = today;
  if ($("putawayLogEndFilter")) $("putawayLogEndFilter").value = today;
  renderPutawayLogs();
}

async function refreshPutawayLogs() {
  const button = $("refreshPutawayLogsBtn");
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    if (!state.isDemoMode && state.user) await loadCollection(COLLECTIONS.putaway, "putawayLogs");
    renderPutawayLogs();
    renderLeaderboard();
  } catch (err) {
    console.error("Putaway refresh failed:", err);
    if ($("putawayLogStatus")) $("putawayLogStatus").textContent = "Refresh failed: " + (err.message || String(err));
  } finally {
    button.disabled = false;
  }
}

function clearPutawayLogFilters() {
  if ($("putawayLogEmployeeFilter")) $("putawayLogEmployeeFilter").value = "";
  if ($("putawayLogStartFilter")) $("putawayLogStartFilter").value = "";
  if ($("putawayLogEndFilter")) $("putawayLogEndFilter").value = "";
  state.putawayLogFilters = { employee: "", start: "", end: "" };
  renderPutawayLogs();
}

function putawayPreview(lines) {
  return (lines || [])
    .slice(0, 3)
    .map((line) => `${line.itemNumber || ""} x${line.quantity || 0} @ ${line.binLocation || ""}`)
    .filter((text) => text.trim() !== "x0 @")
    .join("; ");
}

function renderLogs() {
  renderPutawayLogs();
  renderCycleLogs();
  renderPickingLogs();
  renderLeaderboard();
}

function putawayBatchTimeSummary(group = {}) {
  // One submission is one saved record; keep its time separate from the daily total.
  const bySubmission = new Map();
  for (const line of group.lines || []) {
    const stamp = line.submittedAt;
    const date = parseDateValue(stamp);
    const valid = date && !Number.isNaN(date.getTime());
    const key = String(line.sourceRecordId || "") + "|" + (valid ? date.getTime() : String(line.submittedTime || ""));
    const batch = bySubmission.get(key) || {
      time: valid ? (date.getTime() > Date.now() ? "Future timestamp — review: " : "") + PUTAWAY_ET_BATCH_FORMAT.format(date)
        : (line.submittedTime ? String(line.submittedTime) + " (saved time)" : "Time unavailable"),
      count: 0, sortAt: valid ? date.getTime() : 0
    };
    batch.count++;
    bySubmission.set(key, batch);
  }
  const batches = [...bySubmission.values()].sort((a, b) => b.sortAt - a.sortAt);
  return batches.map(batch =>
    `<div>${escapeHtml(batch.time)} — ${batch.count} putaway${batch.count === 1 ? "" : "s"}</div>`
  ).join("");
}

function renderPutawayLogs() {
  const body = $("putawayLogBody");
  if (!body) return;

  body.innerHTML = "";

  state.putawayDailyGroups = buildPutawayDailyGroups();
  const visibleGroups = filterPutawayGroups(state.putawayDailyGroups);
  const count = visibleGroups.reduce((total, group) => total + group.totalLines, 0);
  const status = $("putawayLogStatus");
  if (status) status.textContent = `${count.toLocaleString()} saved putaway line${count === 1 ? "" : "s"} for the selected dates. Submission times are shown in Eastern time.`;

  if (!visibleGroups.length) {
    body.insertAdjacentHTML("beforeend", `<tr><td colspan="7">No saved putaways for this date range. Use Refresh History to check for new records.</td></tr>`);
    return;
  }

  visibleGroups.forEach((group) => {
    const encodedKey = encodeURIComponent(group.key);
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${escapeHtml(group.workDate || "Date needs review")}</td>
        <td>${putawayBatchTimeSummary(group)}</td>
        <td>${escapeHtml(group.employeeName || "")}</td>
        <td>${group.totalLines || 0}</td>
        <td>${group.totalQty || 0}</td>
        <td>${escapeHtml(putawayPreview(group.lines))}</td>
        <td>
          <div class="row-actions">
            <button type="button" onclick="openPutawayDailyRecord('${encodedKey}', 'view')">View</button>
            <button type="button" onclick="openPutawayDailyRecord('${encodedKey}', 'edit')">Edit</button>
            <button type="button" class="danger" onclick="openPutawayDailyRecord('${encodedKey}', 'delete')">Delete</button>
          </div>
        </td>
      </tr>
    `
    );
  });
}

function renderCycleLogs() {
  const body = $("cycleLogBody");
  if (!body) return;

  body.innerHTML = "";

  state.cycleSessions.forEach((log) => {
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${escapeHtml(log.date || "")}</td>
        <td>${escapeHtml(log.counter || "")}</td>
        <td>${escapeHtml(log.countId || "")}</td>
        <td>${log.lineCount || log.lines?.length || 0}</td>
        <td>${log.varianceLines || 0}</td>
      </tr>
    `
    );
  });
}

function renderPickingLogs() {
  const body = $("pickingLogBody");
  if (!body) return;

  body.innerHTML = "";

  state.pickingSessions.forEach((log) => {
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${escapeHtml(log.date || "")}</td>
        <td>${escapeHtml(log.picker || "")}</td>
        <td>${escapeHtml(log.orderNumber || "")}</td>
        <td>${log.lineCount || log.lines?.length || 0}</td>
        <td>${log.totalPicked || 0}</td>
        <td>${log.issueLines || 0}</td>
      </tr>
    `
    );
  });
}

function renderHistory() {
  const body = $("historyBody");
  if (!body) return;

  body.innerHTML = "";

  if (!state.activityLogs.length) {
    body.insertAdjacentHTML("beforeend", `<tr><td colspan="9">No activity history found yet.</td></tr>`);
    return;
  }

  state.activityLogs.forEach((log) => {
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${escapeHtml(log.date || "")}</td>
        <td>${escapeHtml(log.type || "")}</td>
        <td>${escapeHtml(log.employee || "")}</td>
        <td>${escapeHtml(log.item || "")}</td>
        <td>${escapeHtml(log.qty ?? "")}</td>
        <td>${escapeHtml(log.location || "")}</td>
        <td>${escapeHtml(log.documentNumber || "")}</td>
        <td>${log.dockToStockMinutes || 0} min</td>
        <td>${escapeHtml(log.status || log.reason || "")}</td>
      </tr>
    `
    );
  });
}

function buildItemHistoryRows() {
  const activityRows = (state.activityLogs || []).map((log) => ({
    date: log.date || String(log.createdAt || "").slice(0, 10),
    process: processLabel(log.type),
    worker: log.employee || "",
    item: log.item || "",
    description: log.description || "",
    qty: log.qty ?? "",
    location: log.location || "",
    status: log.status || log.reason || "",
    notes: log.notes || "",
    createdAt: log.createdAt || ""
  }));

  const fallbackRows = [];
  [
    ["putaway", state.putawayLogs],
    ["cycleCount", state.cycleSessions],
    ["orderPicking", state.pickingSessions]
  ].forEach(([type, sessions]) => {
    (sessions || []).forEach((session) => {
      (session.lines || []).forEach((line) => {
        fallbackRows.push({
          date: session.workDate || session.date || String(session.createdAt || "").slice(0, 10),
          process: processLabel(type),
          worker: session.employeeName || session.worker || session.counter || session.picker || "",
          item: line.item || line.itemNumber || "",
          description: line.description || "",
          qty: line.qty ?? line.quantity ?? line.countedQty ?? line.pickedQty ?? "",
          location: line.location || line.binLocation || line.fromSlot || line.slot || "",
          status: line.status || (Number(line.variance || 0) ? "Variance" : line.done ? "Counted" : ""),
          notes: line.notes || line.reason || "",
          createdAt: session.createdAt || ""
        });
      });
    });
  });

  const seen = new Set();
  return [...activityRows, ...fallbackRows]
    .filter((row) => {
      const key = [row.date, row.process, row.worker, row.item, row.qty, row.location, row.createdAt].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)));
}

function formatItemHistoryTimeET(value) {
  if (!value || (typeof value === "string" && !/T\d{2}:\d{2}|\s\d{1,2}:\d{2}/.test(value))) return "";
  const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isFinite(date.getTime()) ? PUTAWAY_ET_SHORT_TIME_FORMAT.format(date) : "";
}

function renderItemHistory() {
  const body = $("itemHistoryBody");
  if (!body) return;

  const item = $("itemHistorySearch")?.value.trim().toLowerCase() || "";
  const worker = $("itemHistoryWorker")?.value.trim().toLowerCase() || "";
  const process = $("itemHistoryProcess")?.value || "";
  const start = $("itemHistoryStart")?.value || "";
  const end = $("itemHistoryEnd")?.value || "";

  state.itemHistoryRows = buildItemHistoryRows().filter((row) => {
    const date = String(row.date || "").slice(0, 10);
    if (item && !String(row.item || "").toLowerCase().includes(item)) return false;
    if (worker && !String(row.worker || "").toLowerCase().includes(worker)) return false;
    if (process && normalizeProcessValue(row.process) !== normalizeProcessValue(process)) return false;
    if (start && date < start) return false;
    if (end && date > end) return false;
    return true;
  });

  // Calculate from the exact filtered rows shown in Item History,
  // not all-time data. One completed Put Away table row = one putaway.
  const putawayRows = state.itemHistoryRows.filter((row) =>
    normalizeProcessValue(row.process) === normalizeProcessValue("putaway") &&
    String(row.status || "").trim().toLowerCase() === "completed"
  );
  const totalUnits = putawayRows.reduce((sum, row) => {
    const value = Number(String(row.qty ?? "").replace(/,/g, "").trim());
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);
  const workDays = new Set(putawayRows.map(row => String(row.date || "").slice(0, 10)).filter(Boolean));
  const putawayCount = $("itemHistoryPutawayCount");
  const putawayQty = $("itemHistoryPutawayQty");
  const putawayDays = $("itemHistoryPutawayDays");
  if (putawayCount) putawayCount.textContent = putawayRows.length.toLocaleString("en-US");
  if (putawayQty) putawayQty.textContent = totalUnits.toLocaleString("en-US");
  if (putawayDays) putawayDays.textContent = workDays.size.toLocaleString("en-US");
  const scope = $("itemHistorySummaryScope");
  if (scope) {
    const names = [];
    if (worker) names.push("Worker: " + ($("itemHistoryWorker")?.value.trim() || ""));
    if (start || end) names.push("Dates: " + (start || "Any") + " to " + (end || "Any"));
    if (item) names.push("Item: " + ($("itemHistorySearch")?.value.trim() || ""));
    scope.textContent = (names.length ? names.join(" · ") : "All dates and workers") +
      " · Completed Put Away rows in the filtered table";
  }
  body.innerHTML = "";

  if (!state.itemHistoryRows.length) {
    body.insertAdjacentHTML("beforeend", `<tr><td colspan="10">No item activity found.</td></tr>`);
    return;
  }

  state.itemHistoryRows.forEach((row) => {
    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr>
        <td>${escapeHtml(row.date || "")}</td>
        <td>${escapeHtml(formatItemHistoryTimeET(row.createdAt) || "—")}</td>
        <td>${escapeHtml(row.process || "")}</td>
        <td>${escapeHtml(row.worker || "")}</td>
        <td>${escapeHtml(row.item || "")}</td>
        <td>${escapeHtml(row.description || "")}</td>
        <td>${escapeHtml(row.qty ?? "")}</td>
        <td>${escapeHtml(row.location || "")}</td>
        <td>${escapeHtml(row.status || "")}</td>
        <td>${escapeHtml(row.notes || "")}</td>
      </tr>
    `
    );
  });
}

function exportItemHistory() {
  if (!state.itemHistoryRows.length) renderItemHistory();
  if (!state.itemHistoryRows.length) return toast("No item history to export.");
  downloadCsv(state.itemHistoryRows.map(row => ({...row, timeET: formatItemHistoryTimeET(row.createdAt)})), `item-history-${new Date().toISOString().slice(0, 10)}.csv`);
}

function processLabel(type) {
  const normalized = normalizeProcessValue(type);
  if (normalized === "putaway") return "Put Away";
  if (normalized === "cyclecount" || normalized === "cycle") return "Cycle Count";
  if (normalized === "orderpicking" || normalized === "picking") return "Order Picking";
  if (normalized === "receiving") return "Receiving";
  return type || "";
}

function normalizeProcessValue(value) {
  return String(value || "").toLowerCase().replace(/[_\s-]+/g, "");
}

function historyStateKey(type) {
  if (type === "putaway") return "putawayLogs";
  if (type === "cycle") return "cycleSessions";
  if (type === "picking") return "pickingSessions";
  return "";
}

function historyCollection(type) {
  if (type === "putaway") return COLLECTIONS.putaway;
  if (type === "cycle") return COLLECTIONS.cycle;
  if (type === "picking") return COLLECTIONS.picking;
  return "";
}

function parseHistoryLines(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn("History lines could not be parsed:", err);
    return [];
  }
}

function historyLineValue(line, keys, fallback = "") {
  for (const key of keys) {
    const value = line?.[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }

  return fallback;
}

function renderHistoryLinesView(lines) {
  const body = $("historyLinesTableBody");
  const notesBody = $("historyLinesNotesBody");
  if (!body || !notesBody) return;

  body.innerHTML = "";
  notesBody.innerHTML = "";

  if (!lines.length) {
    body.insertAdjacentHTML("beforeend", `<tr><td colspan="5">No saved worksheet lines found.</td></tr>`);
  } else {
    lines.forEach((line, index) => {
      const lineNumber = historyLineValue(line, ["line", "lineNumber"], index + 1);
      const item = historyLineValue(line, ["item", "itemNumber", "sku"]);
      const location = historyLineValue(line, ["location", "fromSlot", "slot", "bin"]);
      const qty = historyLineValue(line, ["qty", "countedQty", "pickedQty", "requiredQty"], 0);

      body.insertAdjacentHTML(
        "beforeend",
        `
        <tr>
          <td data-label="#">${index + 1}</td>
          <td data-label="Item">${escapeHtml(item)}</td>
          <td data-label="Location">${escapeHtml(location)}</td>
          <td data-label="Qty">${escapeHtml(qty)}</td>
          <td data-label="Line">${escapeHtml(lineNumber)}</td>
        </tr>
      `
      );
    });
  }

  const notes = lines
    .map((line, index) => ({
      line: historyLineValue(line, ["line", "lineNumber"], index + 1),
      notes: String(historyLineValue(line, ["notes", "note"], "")).trim()
    }))
    .filter((entry) => entry.notes);

  if (!notes.length) {
    notesBody.innerHTML = `<p class="history-no-notes">No notes available for this record.</p>`;
    return;
  }

  notes.forEach((entry) => {
    notesBody.insertAdjacentHTML(
      "beforeend",
      `
      <div class="history-note-row">
        <strong>Line ${escapeHtml(entry.line)}</strong>
        <p>${escapeHtml(entry.notes)}</p>
      </div>
    `
    );
  });
}

function openHistoryRecord(type, id, mode = "view") {
  const key = historyStateKey(type);
  const record = (state[key] || []).find((row) => String(row.id) === String(id));
  if (!record) return;

  const lines = parseHistoryLines(record.lines);
  state.editingHistory = { type, id, mode };
  $("historyModalTitle").textContent = mode === "edit" ? "Edit History Record" : "View History Record";
  $("historyEditDate").value = record.date || record.completedDate || "";
  $("historyEditWorker").value = record.worker || record.counter || record.picker || "";
  $("historyEditReference").value = record.countId || record.orderNumber || "";
  $("historyEditMessage").textContent = mode === "view" ? "Viewing saved worksheet lines." : "";

  const editable = mode === "edit";
  const linesView = $("historyLinesView");
  const linesEditField = $("historyLinesEditField");
  const linesEditor = $("historyEditLines");

  if (linesView) {
    linesView.hidden = editable;
    linesView.classList.toggle("hidden", editable);
  }

  if (linesEditField) {
    linesEditField.hidden = !editable;
    linesEditField.classList.toggle("hidden", !editable);
  }

  if (editable) {
    if (linesEditor) linesEditor.value = JSON.stringify(lines, null, 2);
  } else {
    if (linesEditor) linesEditor.value = "";
    renderHistoryLinesView(lines);
  }

  ["historyEditDate", "historyEditWorker", "historyEditReference", "historyEditLines"].forEach((fieldId) => {
    if ($(fieldId)) $(fieldId).disabled = !editable;
  });
  if ($("saveHistoryEditBtn")) $("saveHistoryEditBtn").classList.toggle("hidden", !editable);
  if ($("deleteHistoryRecordBtn")) $("deleteHistoryRecordBtn").classList.toggle("hidden", false);
  $("historyModal")?.classList.remove("hidden");
  $("historyModal")?.setAttribute("aria-hidden", "false");
}

function closeHistoryModal() {
  state.editingHistory = null;
  $("historyModal")?.classList.add("hidden");
  $("historyModal")?.setAttribute("aria-hidden", "true");
}

async function saveHistoryEdit() {
  const context = state.editingHistory;
  if (!context || context.mode !== "edit") return;

  const key = historyStateKey(context.type);
  const index = (state[key] || []).findIndex((row) => String(row.id) === String(context.id));
  if (index < 0) return;

  let lines;
  try {
    lines = JSON.parse($("historyEditLines")?.value || "[]");
    if (!Array.isArray(lines)) throw new Error("Lines must be a JSON array.");
  } catch (err) {
    $("historyEditMessage").textContent = "Lines must be valid JSON.";
    return;
  }

  const record = { ...state[key][index] };
  record.date = $("historyEditDate")?.value || record.date || "";
  record.completedDate = record.date;
  record.lines = lines;
  record.lineCount = lines.length;

  if (context.type === "putaway") {
    record.worker = $("historyEditWorker")?.value.trim() || "";
    record.employeeName = record.worker;
    record.totalLines = lines.length;
    record.totalQty = lines.reduce((sum, line) => sum + Number(line.qty ?? line.quantity ?? 0), 0);
  }
  if (context.type === "cycle") {
    record.counter = $("historyEditWorker")?.value.trim() || "";
    record.countId = $("historyEditReference")?.value.trim() || "";
    record.varianceLines = lines.filter((line) => Number(line.variance || 0) !== 0).length;
  }
  if (context.type === "picking") {
    record.picker = $("historyEditWorker")?.value.trim() || "";
    record.orderNumber = $("historyEditReference")?.value.trim() || "";
    record.totalPicked = lines.reduce((sum, line) => sum + Number(line.pickedQty || 0), 0);
    record.issueLines = lines.filter((line) => ["Short", "Damaged", "Wrong Slot", "Partial", "Overpicked"].includes(line.status)).length;
  }

  record.updatedAt = new Date().toISOString();
  state[key][index] = record;

  if (state.isDemoMode) {
    persistDemoState();
  } else {
    await db.collection(historyCollection(context.type)).doc(context.id).update(record);
  }

  renderLogs();
  renderHistory();
  renderItemHistory();
  closeHistoryModal();
  toast("History record updated.");
}

async function deleteHistoryRecord() {
  const context = state.editingHistory;
  if (!context) return;
  await deleteHistoryRecordByKey(context.type, context.id);
  closeHistoryModal();
}

async function deleteHistoryRecordByKey(type, id) {
  const key = historyStateKey(type);
  const record = (state[key] || []).find((row) => String(row.id) === String(id));
  if (!record) return;
  if (type === "putaway") {
    toast("Use the Putaway Log detail view to delete individual lines.");
    return;
  }
  if (!confirm(`Delete ${processLabel(type)} history record?`)) return;

  state[key] = state[key].filter((row) => String(row.id) !== String(id));

  if (state.isDemoMode) {
    persistDemoState();
  } else {
    await db.collection(historyCollection(type)).doc(id).delete();
  }

  renderLogs();
  renderHistory();
  renderItemHistory();
  toast("History record deleted.");
}

function findPutawayDailyGroup(encodedKey) {
  const key = decodeURIComponent(encodedKey || "");
  if (!state.putawayDailyGroups.length) state.putawayDailyGroups = buildPutawayDailyGroups();
  return state.putawayDailyGroups.find((group) => group.key === key);
}

function openPutawayDailyRecord(encodedKey, mode = "view") {
  const group = findPutawayDailyGroup(encodedKey);
  if (!group) return toast("Putaway record not found.");

  state.editingPutawayDaily = { key: group.key, mode };

  if ($("putawayDailyModalTitle")) {
    $("putawayDailyModalTitle").textContent = `${mode === "view" ? "View" : mode === "edit" ? "Edit" : "Delete"} Putaway Lines`;
  }
  if ($("putawayDailyModalSummary")) {
    $("putawayDailyModalSummary").textContent = `${group.employeeName} - ${group.workDate} - ${group.totalLines} line${group.totalLines === 1 ? "" : "s"}`;
  }

  renderPutawayDailyModalLines(group, mode);
  $("putawayDailyModal")?.classList.remove("hidden");
  $("putawayDailyModal")?.setAttribute("aria-hidden", "false");
}

function closePutawayDailyModal() {
  state.editingPutawayDaily = null;
  $("putawayDailyModal")?.classList.add("hidden");
  $("putawayDailyModal")?.setAttribute("aria-hidden", "true");
}

function renderPutawayDailyModalLines(group, mode) {
  const body = $("putawayDailyLinesBody");
  if (!body) return;
  body.innerHTML = "";

  if (!group.lines.length) {
    body.insertAdjacentHTML("beforeend", `<tr><td colspan="8">No saved lines remain for this employee and date.</td></tr>`);
    return;
  }

  putawayLinesWithGaps(group.lines).forEach((line, index) => {
    const rowKey = `${line.sourceRecordId}|${line.sourceLineIndex}`;
    const actionCell = mode === "view"
      ? ""
      : mode === "edit"
        ? `<button type="button" class="primary" onclick="savePutawayDailyLine('${escapeHtml(line.sourceRecordId)}', ${Number(line.sourceLineIndex)})">Save Line</button>`
        : `<button type="button" class="danger" onclick="deletePutawayDailyLine('${escapeHtml(line.sourceRecordId)}', ${Number(line.sourceLineIndex)})">Delete Line</button>`;
    const valueCell = (field, value, type = "text") => {
      if (mode === "view" || mode === "delete") return escapeHtml(value);
      return `<input id="putawayLine_${escapeHtml(rowKey)}_${field}" type="${type}" value="${escapeHtml(value)}" />`;
    };

    body.insertAdjacentHTML(
      "beforeend",
      `
      <tr class="${line.possibleDowntime ? "downtime-flag" : ""}">
        <td>${index + 1}</td>
        <td>${valueCell("item", line.itemNumber)}</td>
        <td>${valueCell("qty", line.quantity, "number")}</td>
        <td>${valueCell("bin", line.binLocation)}</td>
        <td>${escapeHtml(parseDateValue(line.submittedAt)?.toLocaleString("en-US",{timeZone:"America/New_York"}) || "Time unavailable")}</td>
        <td>${escapeHtml(formatSubmittedTime(line.submittedAt) || line.submittedTime || "Time unavailable")}</td>
        <td>
          <span class="${line.possibleDowntime ? "gap-badge alert" : "gap-badge"}">${escapeHtml(formatGapMinutes(line.gapMinutes))}</span>
          ${line.possibleDowntime ? `<span class="downtime-label">Possible downtime</span>` : ""}
        </td>
        <td>
          ${mode === "edit" ? valueCell("notes", line.notes) : escapeHtml(line.notes || "")}
          <div class="row-actions putaway-line-actions">${actionCell}</div>
        </td>
      </tr>
    `
    );
  });
}

function findPutawayRecord(recordId) {
  return state.putawayLogs.find((record) => String(record.id) === String(recordId));
}

async function updatePutawayRecordLines(recordId, updateFn) {
  let record = findPutawayRecord(recordId);
  if (!record) return toast("Putaway record not found.");

  if (!state.isDemoMode) {
    const snapshot = await db.collection(COLLECTIONS.putaway).doc(recordId).get();
    if (snapshot.exists) {
      record = { id: snapshot.id, ...snapshot.data() };
    }
  }

  const normalized = normalizePutawayRecord(record);
  const nextLines = updateFn([...(normalized.lines || [])]).map(normalizePutawayLineForSave);
  const now = new Date().toISOString();
  const updated = {
    ...normalized,
    ...tenantDocumentFields(),
    lines: nextLines,
    ...putawayRecordTotals(nextLines),
    updatedAt: now,
    updatedBy: state.user?.uid || "",
    updatedByEmail: state.user?.email || ""
  };

  const index = state.putawayLogs.findIndex((row) => String(row.id) === String(recordId));
  if (index >= 0) state.putawayLogs[index] = updated;

  if (state.isDemoMode) {
    persistDemoState();
  } else {
    await db.collection(COLLECTIONS.putaway).doc(recordId).set(updated, { merge: true });
  }

  renderLogs();
  renderHistory();
  renderItemHistory();
  renderLeaderboard();

  if (state.editingPutawayDaily) {
    const group = findPutawayDailyGroup(encodeURIComponent(state.editingPutawayDaily.key));
    if (group) {
      renderPutawayDailyModalLines(group, state.editingPutawayDaily.mode);
      if ($("putawayDailyModalSummary")) {
        $("putawayDailyModalSummary").textContent = `${group.employeeName} - ${group.workDate} - ${group.totalLines} line${group.totalLines === 1 ? "" : "s"}`;
      }
    }
  }
}

async function savePutawayDailyLine(recordId, lineIndex) {
  const rowKey = `${recordId}|${lineIndex}`;
  await updatePutawayRecordLines(recordId, (lines) => {
    if (!lines[lineIndex]) return lines;
    lines[lineIndex] = normalizePutawayLineForSave({
      ...lines[lineIndex],
      itemNumber: $(`putawayLine_${rowKey}_item`)?.value || "",
      quantity: $(`putawayLine_${rowKey}_qty`)?.value || 0,
      binLocation: $(`putawayLine_${rowKey}_bin`)?.value || "",
      notes: $(`putawayLine_${rowKey}_notes`)?.value || ""
    }, lineIndex);
    return lines;
  });
  toast("Putaway line updated.");
}

async function deletePutawayDailyLine(recordId, lineIndex) {
  if (!confirm("Delete this putaway line?")) return;
  await updatePutawayRecordLines(recordId, (lines) => {
    const index = Number(lineIndex);
    if (!lines[index]) return lines;
    lines[index] = {
      ...lines[index],
      active: false,
      status: "Deleted",
      deletedAt: new Date().toISOString(),
      deletedBy: state.user?.uid || "",
      deletedByEmail: state.user?.email || ""
    };
    return lines;
  });
  toast("Putaway line deleted.");
}

window.openHistoryRecord = openHistoryRecord;
window.deleteHistoryRecordByKey = deleteHistoryRecordByKey;
window.buildPutawayDailyGroups = buildPutawayDailyGroups;
window.openPutawayDailyRecord = openPutawayDailyRecord;
window.savePutawayDailyLine = savePutawayDailyLine;
window.deletePutawayDailyLine = deletePutawayDailyLine;

/* ---------------------------
   CYCLE COUNT PRODUCTION
   Additive storage only. Existing keys and old records are preserved.
---------------------------- */

function allWarehouseStorageKeys() {
  return [
    DEMO_STORAGE_KEY,
    TIMER_STORAGE_KEY,
    SETTINGS_STORAGE_KEY,
    TERMS_STORAGE_KEY,
    PUTAWAY_DRAFT_KEY,
    CYCLE_TIMER_KEY,
    CYCLE_AUDIT_KEY,
    CYCLE_PRODUCTION_KEY,
    COUNT_CREATION_KEY,
    VARIANCE_RESEARCH_KEY,
    HOLD_BATCH_KEY,
    HIGH_RISK_KEY,
    ROOT_CAUSE_KEY,
    DEMO_PRODUCTION_CLEANUP_KEY
  ];
}

function cycleProductionStorageKeys() {
  return [
    CYCLE_TIMER_KEY,
    CYCLE_AUDIT_KEY,
    CYCLE_PRODUCTION_KEY,
    COUNT_CREATION_KEY,
    VARIANCE_RESEARCH_KEY,
    HOLD_BATCH_KEY,
    HIGH_RISK_KEY,
    ROOT_CAUSE_KEY
  ];
}

function isCycleProductionStorageKey(key) {
  return cycleProductionStorageKeys().includes(key);
}

function initializeDataProtection() {
  window.warehouseOpsRollbackLatestBackup = rollbackLatestWarehouseOpsBackup;
  // Do not duplicate every dataset on page load. A full localStorage quota
  // previously threw here and prevented the login event handlers from loading.
  storageBackupCreatedThisSession = false;
}

function backupKnownStorageKeys(reason = "manual") {
  const created = [];
  const timestamp = new Date().toISOString();
  let metadata = readArrayJson(DATA_BACKUP_META_KEY);

  allWarehouseStorageKeys().forEach((key) => {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return;

    const prior = metadata.filter((entry) => entry.key === key && entry.backupKey
      && window.localStorage.getItem(entry.backupKey) !== null);
    const latest = prior[0];
    // Avoid making another full copy when this dataset has not changed.
    if (latest && window.localStorage.getItem(latest.backupKey) === raw) return;

    const backupKey = nextBackupKey(key);
    try {
      window.localStorage.setItem(backupKey, raw);
      created.push({ key, backupKey, timestamp, reason });

      // Retain at most two valid rollback copies per dataset.
      // Only prune older copies after the new copy was saved successfully.
      prior.slice(1).forEach((entry) => window.localStorage.removeItem(entry.backupKey));
      metadata = metadata.filter((entry) => !prior.slice(1).some((old) => old.backupKey === entry.backupKey));
    } catch (err) {
      if (err?.name === "QuotaExceededError") {
        console.warn("WarehouseOS: browser storage full; skipping optional local backup for", key);
      } else {
        console.warn("WarehouseOS: could not create local backup for", key, err);
      }
    }
  });

  if (created.length) {
    metadata = [...created, ...metadata].slice(0, 100);
    try {
      window.localStorage.setItem(DATA_BACKUP_META_KEY, JSON.stringify(metadata));
    } catch (err) {
      console.warn("WarehouseOS: backup metadata could not be saved.", err);
    }
  }

  return created;
}

function nextBackupKey(key) {
  let version = 1;
  while (window.localStorage.getItem(`${key}_backup_v${version}`) !== null) {
    version += 1;
  }
  return `${key}_backup_v${version}`;
}

function rollbackLatestWarehouseOpsBackup() {
  if (!canResetTimer()) return toast("Only Supervisor/Admin can run rollback.");
  if (!confirm("Restore latest localStorage backups for WarehouseOS keys? Current values will be backed up first.")) return;

  backupKnownStorageKeys("pre_rollback");
  const metadata = readArrayJson(DATA_BACKUP_META_KEY);
  const restored = [];

  allWarehouseStorageKeys().forEach((key) => {
    const latest = metadata.find((entry) => entry.key === key && entry.backupKey);
    if (!latest) return;
    const raw = window.localStorage.getItem(latest.backupKey);
    if (raw === null) return;
    window.localStorage.setItem(key, raw);
    restored.push(key);
  });

  reloadCycleProductionState();
  renderCyclePacketTimer();
  renderCycleProductionDashboard();
  toast(restored.length ? `Rollback restored ${restored.length} keys.` : "No backups were available to restore.");
}

function safeWriteStorageKey(key, value, reason) {
  if (!storageBackupCreatedThisSession) {
    backupKnownStorageKeys(reason);
    storageBackupCreatedThisSession = true;
  }
  window.localStorage.setItem(key, JSON.stringify(value));
}

function safeSaveArray(key, stateKey, rows, reason) {
  const safeRows = Array.isArray(rows) ? rows : [];
  if (state.isDemoMode && isCycleProductionStorageKey(key)) {
    state[stateKey] = safeRows;
    persistDemoState();
    return;
  }
  safeWriteStorageKey(key, safeRows, reason);
  state[stateKey] = safeRows;
}

function safeUpsertArrayRecord(key, stateKey, record, reason) {
  if (!record || !validateRecordId(record.id)) {
    console.error("Invalid record blocked:", record);
    toast("Record was not saved because its ID was invalid.");
    return null;
  }
  const rows = state.isDemoMode && isCycleProductionStorageKey(key)
    ? (Array.isArray(state[stateKey]) ? state[stateKey] : [])
    : readArrayJson(key);
  const index = rows.findIndex((row) => row.id === record.id);
  const merged = index >= 0
    ? { ...rows[index], ...record, updatedAt: new Date().toISOString() }
    : { ...record, createdAt: record.createdAt || new Date().toISOString() };
  const nextRows = index >= 0
    ? rows.map((row, idx) => (idx === index ? merged : row))
    : [merged, ...rows];
  safeSaveArray(key, stateKey, nextRows, reason);
  return merged;
}

function validateRecordId(id) {
  return typeof id === "string" && /^[a-z0-9_-]{3,}$/i.test(id);
}

function reloadCycleProductionState() {
  if (state.isDemoMode) {
    const savedDemoState = readDemoState();
    applyDemoCycleProductionState(savedDemoState || buildDemoState());
    return;
  }

  removeDemoCycleProductionFromStandardStorage();
  state.cycleTimers = readArrayJson(CYCLE_TIMER_KEY);
  state.cycleProduction = readArrayJson(CYCLE_PRODUCTION_KEY);
  state.countCreationLog = readArrayJson(COUNT_CREATION_KEY);
  state.varianceResearchLog = readArrayJson(VARIANCE_RESEARCH_KEY);
  state.holdBatchLog = readArrayJson(HOLD_BATCH_KEY);
  state.highRiskInventory = readArrayJson(HIGH_RISK_KEY);
  state.rootCauseLog = readArrayJson(ROOT_CAUSE_KEY);
  state.cycleAuditLog = readArrayJson(CYCLE_AUDIT_KEY);
}

function initializeCycleProductionData() {
  const today = todayValue();
  if ($("cycleTimerDate")) $("cycleTimerDate").value = today;
  ["creationDate", "varianceDate", "holdDate", "riskDate"].forEach((id) => {
    if ($(id) && !$(id).value) $(id).value = today;
  });
  if (state.isDemoMode) {
    applyDemoCycleProductionState(readDemoState() || buildDemoState());
  } else {
    reloadCycleProductionState();
  }
  syncSupervisorControls();
}

function removeDemoCycleProductionFromStandardStorage() {
  if (state.isDemoMode) return 0;
  const userEmail = String(state.user?.email || "").toLowerCase();
  const cleanupReason = DEMO_PRODUCTION_USER_EMAILS.has(userEmail)
    ? `demo_cleanup_${userEmail}`
    : "demo_cleanup_standard_mode";
  const targets = [
    { key: CYCLE_TIMER_KEY, stateKey: "cycleTimers" },
    { key: CYCLE_AUDIT_KEY, stateKey: "cycleAuditLog" },
    { key: CYCLE_PRODUCTION_KEY, stateKey: "cycleProduction" },
    { key: COUNT_CREATION_KEY, stateKey: "countCreationLog" },
    { key: VARIANCE_RESEARCH_KEY, stateKey: "varianceResearchLog" },
    { key: HOLD_BATCH_KEY, stateKey: "holdBatchLog" },
    { key: HIGH_RISK_KEY, stateKey: "highRiskInventory" },
    { key: ROOT_CAUSE_KEY, stateKey: "rootCauseLog" }
  ];
  let removedTotal = 0;

  targets.forEach(({ key, stateKey }) => {
    const rows = readArrayJson(key);
    if (!rows.length) {
      state[stateKey] = rows;
      return;
    }

    const keptRows = rows.filter((row) => !isDemoCycleProductionRecord(row));
    const removed = rows.length - keptRows.length;
    removedTotal += removed;

    if (removed > 0) {
      safeSaveArray(key, stateKey, keptRows, cleanupReason);
    } else {
      state[stateKey] = rows;
    }
  });

  if (removedTotal > 0) {
    writeDemoProductionCleanupReceipt(userEmail || "standard_mode", removedTotal);
  }

  return removedTotal;
}

function writeDemoProductionCleanupReceipt(userEmail, removedTotal) {
  const receipts = readArrayJson(DEMO_PRODUCTION_CLEANUP_KEY);
  safeWriteStorageKey(DEMO_PRODUCTION_CLEANUP_KEY, [
    {
      id: createLocalId("demo-cleanup"),
      userEmail,
      removedTotal,
      timestamp: new Date().toISOString(),
      note: "Removed seeded cycle count production demo records from standard app storage only."
    },
    ...receipts
  ].slice(0, 50), "demo_production_cleanup_receipt");
}

function isDemoCycleProductionRecord(row = {}) {
  const id = String(row.id || "").toLowerCase();
  const stockCountId = String(row.stockCountId || row.countId || "").toUpperCase();
  const employee = String(row.employee || "").toLowerCase();
  const startedBy = String(row.timing?.startedBy || row.startedBy || "").toLowerCase();
  const finishedBy = String(row.timing?.finishedBy || row.finishedBy || "").toLowerCase();
  const demoEmployees = ["ava patel", "diego martinez", "jordan lee", "maya chen"];
  const demoIdPrefixes = ["timer-demo-", "creation-demo-", "variance-demo-", "hold-demo-", "risk-demo-", "audit-demo-", "demo-"];

  return demoIdPrefixes.some((prefix) => id.startsWith(prefix))
    || stockCountId.startsWith("COUNT-DEMO")
    || (demoEmployees.includes(employee) && (startedBy === DEMO_USER.email || finishedBy === DEMO_USER.email));
}

function buildDemoCycleProductionState() {
  const seeds = buildCycleProductionDemoRecords();
  return {
    cycleTimers: seeds.timers,
    cycleProduction: [],
    countCreationLog: seeds.creation,
    varianceResearchLog: seeds.variance,
    holdBatchLog: seeds.holdBatch,
    highRiskInventory: seeds.highRisk,
    rootCauseLog: seeds.rootCause,
    cycleAuditLog: seeds.audit
  };
}

function buildCycleProductionDemoRecords() {
  const baseDate = todayValue();
  const yesterday = localDateKey(new Date(Date.now() - 86400000));
  const twoDaysAgo = localDateKey(new Date(Date.now() - 2 * 86400000));
  const now = Date.now();
  const adjusted = demoTimer("timer-demo-adjusted", "Maya Chen", "COUNT-DEMO-105", twoDaysAgo, "2", demoTimestamp(2, 12, 0), demoTimestamp(2, 14, 20), 118, []);
  adjusted.timing.status = "supervisor_adjusted";
  adjusted.supervisorNote = "Adjusted for confirmed lunch overlap.";
  return {
    timers: [
      demoTimer("timer-demo-normal", "Diego Martinez", "COUNT-DEMO-100", baseDate, "1", new Date(now - 105 * 60000).toISOString(), new Date(now - 30 * 60000).toISOString(), 100, []),
      demoTimer("timer-demo-mixed", "Maya Chen", "COUNT-DEMO-101", yesterday, "1", demoTimestamp(1, 8, 0), demoTimestamp(1, 9, 25), 86, [demoDelay("Mixed Product", "Mixed cartons in A3-07 needed sort before count.")]),
      demoTimer("timer-demo-lift", "Diego Martinez", "COUNT-DEMO-102", yesterday, "2", demoTimestamp(1, 10, 0), demoTimestamp(1, 11, 40), 92, [demoDelay("Waiting For Lift", "Needed lift driver to pull top rack pallet.")]),
      { ...demoTimer("timer-demo-flag", "Jordan Lee", "COUNT-DEMO-103", twoDaysAgo, "1", demoTimestamp(2, 7, 0), demoTimestamp(2, 7, 3), 60, []), flags: [buildFlag("packet_under_5_minutes", "high", "Packet finished in under 5 minutes.")] },
      {
        id: "timer-demo-active",
        employee: "Ava Patel",
        stockCountId: "COUNT-DEMO-104",
        date: baseDate,
        packetNumber: "3",
        lineCount: 0,
        timing: { packetStartedAt: new Date(now - 42 * 60000).toISOString(), packetFinishedAt: null, totalElapsedMinutes: null, activeMinutes: null, startedBy: "demo@warehouse-ops-app.local", finishedBy: "", status: "active", deviceInfo: deviceInfo() },
        delayNotes: [],
        flags: [],
        createdAt: new Date(now - 42 * 60000).toISOString()
      },
      adjusted
    ],
    creation: [{ id: "creation-demo-1", date: baseDate, employee: "Maya Chen", stockCountId: "COUNT-DEMO-100", packetsCreated: 2, countLinesCreated: 205, reason: "ABC Count", notes: "GP packet created for fast movers.", createdAt: new Date().toISOString() }],
    variance: [{ id: "variance-demo-1", date: baseDate, employee: "Diego Martinez", stockCountId: "COUNT-DEMO-101", itemNumber: "SKU-7720", binLocation: "C1-02", varianceQuantity: -2, varianceDollarAmount: 184, status: "Researching", rootCause: "Picking Error", actionTaken: "Recounted", notes: "Found short-pick pattern in history.", createdAt: new Date().toISOString() }],
    holdBatch: [{ id: "hold-demo-1", date: baseDate, employee: "Ava Patel", batchId: "HB-4451", itemNumber: "SKU-2207", binLocation: "A3-07", issueType: "Negative Quantity", status: "Open", actionTaken: "Sent To Supervisor", notes: "Needs GP quantity review.", createdAt: new Date().toISOString() }],
    highRisk: [{ id: "risk-demo-1", dateAdded: baseDate, itemNumber: "SKU-1188", binLocation: "B2-09", aisle: "B", riskType: "Fast Mover", priority: "High", notes: "Count weekly until variance trend stabilizes.", lastCountDate: yesterday, nextRecommendedCountDate: baseDate, status: "Active", createdAt: new Date().toISOString() }],
    rootCause: [],
    audit: []
  };
}

function demoTimer(id, employee, stockCountId, date, packetNumber, startedAt, finishedAt, lineCount, delayNotes) {
  const minutes = Math.max(0, Math.round((new Date(finishedAt).getTime() - new Date(startedAt).getTime()) / 60000));
  return { id, employee, stockCountId, date, packetNumber, lineCount, timing: { packetStartedAt: startedAt, packetFinishedAt: finishedAt, totalElapsedMinutes: minutes, activeMinutes: minutes, startedBy: "demo@warehouse-ops-app.local", finishedBy: "demo@warehouse-ops-app.local", status: "finished", deviceInfo: deviceInfo() }, delayNotes, flags: [], createdAt: startedAt };
}

function demoDelay(reason, note) {
  return { id: createLocalId("delay"), timestamp: new Date().toISOString(), employee: "Demo User", reason, note, approvalStatus: "pending", supervisorNote: "", reviewedBy: "", reviewedAt: "" };
}

function currentRole() {
  return String(state.settings.operatorRole || "worker").toLowerCase();
}

function syncSupervisorControls() {
  const supervisor = canResetTimer();
  document.querySelectorAll(".supervisor-only-action").forEach((el) => {
    el.disabled = !supervisor;
    el.classList.toggle("hidden", !supervisor);
  });
}

function cycleTimerFormValues() {
  return { employee: $("cycleTimerEmployee")?.value || $("cycleWorker")?.value || currentOperatorName(), stockCountId: $("cycleTimerCountId")?.value.trim() || $("cycleId")?.value.trim() || "", date: $("cycleTimerDate")?.value || $("cycleDate")?.value || todayValue(), packetNumber: $("cycleTimerPacket")?.value.trim() || "" };
}

function findActiveCycleTimer(values = cycleTimerFormValues()) {
  return state.cycleTimers.find((timer) => timer.timing?.status === "active" && timer.employee === values.employee && (!values.stockCountId || timer.stockCountId === values.stockCountId));
}

function startCyclePacket() {
  const values = cycleTimerFormValues();
  if (!values.employee || !values.stockCountId || !values.date) return toast("Employee, Stock Count ID, and Date are required.");
  if (state.cycleTimers.some((timer) => timer.timing?.status === "active" && timer.employee === values.employee)) return toast("This employee already has an active unfinished packet.");
  const startedAt = new Date().toISOString();
  const record = { id: createLocalId("cycle-timer"), ...values, lineCount: 0, timing: { packetStartedAt: startedAt, packetFinishedAt: null, totalElapsedMinutes: null, activeMinutes: null, startedBy: state.user?.email || "", finishedBy: "", status: "active", deviceInfo: deviceInfo() }, delayNotes: [], flags: [], createdAt: startedAt };
  safeUpsertArrayRecord(CYCLE_TIMER_KEY, "cycleTimers", record, "cycle_packet_started");
  writeCycleAudit("packet_started", record, null, record);
  renderCyclePacketTimer();
  renderCycleProductionDashboard();
  toast("Cycle count packet started.");
}

function finishCyclePacket() {
  const active = findActiveCycleTimer(cycleTimerFormValues());
  if (!active) return toast("Start a packet before finishing.");
  const startedMs = new Date(active.timing.packetStartedAt).getTime();
  if (!startedMs || Number.isNaN(startedMs)) return toast("Invalid start timestamp. Supervisor review required.");
  const lines = collectCycleLines();
  const minutes = Math.max(0, Math.round((Date.now() - startedMs) / 60000));
  const next = { ...active, lineCount: lines.length, varianceLines: lines.filter((line) => Number(line.variance || 0) !== 0).length, timing: { ...active.timing, packetFinishedAt: new Date().toISOString(), totalElapsedMinutes: minutes, activeMinutes: minutes, finishedBy: state.user?.email || "", status: "finished" } };
  next.flags = buildCycleFlags(next);
  safeUpsertArrayRecord(CYCLE_TIMER_KEY, "cycleTimers", next, "cycle_packet_finished");
  writeCycleAudit("packet_finished", next, active, next);
  renderCyclePacketTimer();
  renderCycleProductionDashboard();
  toast("Cycle count packet finished.");
}

function addCycleDelayNote() {
  const active = findActiveCycleTimer(cycleTimerFormValues());
  if (!active) return toast("Start a packet before adding delay notes.");
  const reason = $("cycleDelayReason")?.value || "Normal";
  const note = $("cycleDelayNote")?.value.trim() || "";
  if (reason === "Other" && !note) return toast("Notes are required when Delay Reason is Other.");
  const delay = { id: createLocalId("delay"), timestamp: new Date().toISOString(), employee: active.employee, reason, note, approvalStatus: "pending", supervisorNote: "", reviewedBy: "", reviewedAt: "" };
  const next = { ...active, delayNotes: [...(active.delayNotes || []), delay] };
  next.flags = buildCycleFlags(next);
  safeUpsertArrayRecord(CYCLE_TIMER_KEY, "cycleTimers", next, "cycle_delay_added");
  writeCycleAudit("delay_added", next, null, delay);
  if ($("cycleDelayNote")) $("cycleDelayNote").value = "";
  renderCyclePacketTimer();
  renderCycleProductionDashboard();
}

function resetCyclePacketBySupervisor() {
  if (!canResetTimer()) return toast("Only Supervisor/Admin can reset cycle timers.");
  const active = findActiveCycleTimer();
  if (!active) return toast("No active matching packet to reset.");
  const next = { ...active, timing: { ...active.timing, status: "supervisor_adjusted", packetFinishedAt: null, totalElapsedMinutes: null, activeMinutes: null }, supervisorNote: "Timer reset by Supervisor/Admin.", flags: [...(active.flags || []), buildFlag("timer_reset_by_admin", "medium", "Timer reset by Supervisor/Admin.")] };
  safeUpsertArrayRecord(CYCLE_TIMER_KEY, "cycleTimers", next, "cycle_timer_reset");
  writeCycleAudit("timer_reset_by_admin", next, active, next);
  renderCyclePacketTimer();
  renderCycleProductionDashboard();
}

function voidCyclePacketBySupervisor() {
  if (!canResetTimer()) return toast("Only Supervisor/Admin can void cycle timers.");
  const values = cycleTimerFormValues();
  const timer = findActiveCycleTimer(values) || state.cycleTimers.find((row) => row.employee === values.employee && row.stockCountId === values.stockCountId);
  if (!timer) return toast("No matching packet found.");
  const next = { ...timer, timing: { ...(timer.timing || {}), status: "voided" }, flags: [...(timer.flags || []), buildFlag("record_voided_by_admin", "high", "Record voided by Supervisor/Admin.")] };
  safeUpsertArrayRecord(CYCLE_TIMER_KEY, "cycleTimers", next, "cycle_timer_voided");
  writeCycleAudit("record_voided_by_admin", next, timer, next);
  renderCyclePacketTimer();
  renderCycleProductionDashboard();
}

function renderCyclePacketTimer() {
  syncSupervisorControls();
  const values = cycleTimerFormValues();
  const active = findActiveCycleTimer(values) || state.cycleTimers.find((timer) => timer.timing?.status === "active" && timer.employee === values.employee);
  const status = active?.timing?.status || "inactive";
  if ($("cycleTimerStatusBadge")) {
    $("cycleTimerStatusBadge").textContent = titleCase(status);
    $("cycleTimerStatusBadge").className = `status-pill ${status}`;
  }
  if ($("cyclePacketClock")) {
    const startedMs = active?.timing?.packetStartedAt ? new Date(active.timing.packetStartedAt).getTime() : 0;
    $("cyclePacketClock").textContent = startedMs ? formatDuration(Date.now() - startedMs) : "00:00:00";
  }
  if ($("cyclePacketStartedAt")) $("cyclePacketStartedAt").textContent = active?.timing?.packetStartedAt ? formatDateTime(active.timing.packetStartedAt) : "-";
  if ($("cyclePacketFinishedAt")) $("cyclePacketFinishedAt").textContent = active?.timing?.packetFinishedAt ? formatDateTime(active.timing.packetFinishedAt) : "-";
  if ($("finishCyclePacketBtn")) $("finishCyclePacketBtn").disabled = !active;
  if ($("cycleTimerMessage")) $("cycleTimerMessage").textContent = active ? `Active packet for ${active.employee} / ${active.stockCountId}.` : "No active packet selected.";
}

function startCycleItemTimer(row) {
  if (!row) return;
  row.dataset.itemStartedAt = new Date().toISOString();
  row.dataset.itemFinishedAt = "";
  row.dataset.itemMinutes = "";
  updateItemTimerDisplay(row);
  writeCycleAudit("item_started", { stockCountId: $("cycleId")?.value || "" }, null, collectCycleLineFromRow(row));
}

function endCycleItemTimer(row) {
  if (!row) return;
  if (!row.dataset.itemStartedAt) return toast("Start item before ending item.");
  row.dataset.itemFinishedAt = new Date().toISOString();
  row.dataset.itemMinutes = String(Math.max(0, Math.round((new Date(row.dataset.itemFinishedAt) - new Date(row.dataset.itemStartedAt)) / 60000)));
  updateItemTimerDisplay(row);
  writeCycleAudit("item_finished", { stockCountId: $("cycleId")?.value || "" }, null, collectCycleLineFromRow(row));
}

function updateItemTimerDisplay(row) {
  const el = row.querySelector(".item-minutes");
  if (el) el.textContent = row.dataset.itemMinutes ? `${row.dataset.itemMinutes} min` : row.dataset.itemStartedAt ? "Running" : "0 min";
}

function collectCycleLineFromRow(row) {
  return { item: rowValue(row, ".cycle-item"), location: rowValue(row, ".cycle-location"), itemStartedAt: row.dataset.itemStartedAt || null, itemFinishedAt: row.dataset.itemFinishedAt || null, itemMinutes: row.dataset.itemMinutes || null };
}

function buildCycleFlags(record) {
  const flags = [...(record.flags || [])];
  const add = (type, severity, message) => {
    if (!flags.some((flag) => flag.type === type)) flags.push(buildFlag(type, severity, message));
  };
  const minutes = Number(record.timing?.activeMinutes ?? record.timing?.totalElapsedMinutes ?? 0);
  const lineCount = Number(record.lineCount || 0);
  const countsPerHour = minutes > 0 ? lineCount / minutes * 60 : 0;
  if (record.timing?.status === "finished" && minutes < 5) add("packet_under_5_minutes", "high", "Packet finished in under 5 minutes.");
  if (record.timing?.status === "active" && elapsedMinutes(record.timing.packetStartedAt) > 240) add("packet_over_4_hours", "high", "Packet active over 4 hours.");
  if (record.timing?.status === "active" && !record.timing?.packetFinishedAt) add("missing_finish_time", "medium", "Packet is active with no finish time.");
  if ((record.delayNotes || []).some((note) => note.reason === "Other" && !note.note)) add("other_delay_no_notes", "medium", "Other delay reason has no notes.");
  if ((record.delayNotes || []).length > 3) add("more_than_3_delay_notes", "medium", "More than 3 delay notes on one packet.");
  if (record.timing?.status === "finished" && lineCount === 0) add("finished_zero_lines", "high", "Finished packet has 0 count lines.");
  if (countsPerHour > 300) add("counts_per_hour_high", "medium", "Counts per hour unusually high.");
  if (record.timing?.status === "finished" && countsPerHour > 0 && countsPerHour < 25) add("counts_per_hour_low", "medium", "Counts per hour unusually low.");
  return flags;
}

function buildFlag(type, severity, message) {
  return { type, severity, message, createdAt: new Date().toISOString(), reviewed: false, reviewedBy: "", reviewedAt: "", supervisorNote: "" };
}

function elapsedMinutes(iso) {
  const ms = iso ? new Date(iso).getTime() : 0;
  return ms ? Math.round((Date.now() - ms) / 60000) : 0;
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(totalSeconds / 3600))}:${pad(Math.floor((totalSeconds % 3600) / 60))}:${pad(totalSeconds % 60)}`;
}

function deviceInfo() {
  return { userAgent: navigator.userAgent, platform: navigator.platform || "", capturedAt: new Date().toISOString() };
}

function writeCycleAudit(actionType, context = {}, oldValue = null, newValue = null) {
  const entry = { id: createLocalId("audit"), timestamp: new Date().toISOString(), actionType, employee: context.employee || currentOperatorName(), role: currentRole(), stockCountId: context.stockCountId || context.countId || $("cycleId")?.value || "", itemNumber: newValue?.item || newValue?.itemNumber || "", oldValue, newValue, notes: context.supervisorNote || "", deviceInfo: deviceInfo() };
  safeUpsertArrayRecord(CYCLE_AUDIT_KEY, "cycleAuditLog", entry, `audit_${actionType}`);
}

function currentRole() {
  return String(state.settings.operatorRole || "worker").toLowerCase();
}

function saveCountCreationLog() {
  const record = { id: createLocalId("creation"), date: $("creationDate")?.value || todayValue(), employee: $("creationEmployee")?.value || currentOperatorName(), stockCountId: $("creationCountId")?.value.trim() || "", packetsCreated: Number($("creationPackets")?.value || 0), countLinesCreated: Number($("creationLines")?.value || 0), reason: $("creationReason")?.value || "Other", notes: $("creationNotes")?.value.trim() || "" };
  if (!record.employee || !record.stockCountId) return toast("Employee and Stock Count ID are required.");
  safeUpsertArrayRecord(COUNT_CREATION_KEY, "countCreationLog", record, "count_creation_added");
  writeCycleAudit("count_creation_added", record, null, record);
  renderCycleProductionDashboard();
}

function saveVarianceResearchLog() {
  const record = { id: createLocalId("variance"), date: $("varianceDate")?.value || todayValue(), employee: $("varianceEmployee")?.value || currentOperatorName(), stockCountId: $("varianceCountId")?.value.trim() || "", itemNumber: $("varianceItem")?.value.trim() || "", binLocation: $("varianceBin")?.value.trim() || "", varianceQuantity: Number($("varianceQty")?.value || 0), varianceDollarAmount: Number($("varianceDollars")?.value || 0), status: $("varianceStatus")?.value || "Open", rootCause: $("varianceRootCause")?.value || "Unknown", actionTaken: $("varianceAction")?.value || "", notes: $("varianceNotes")?.value.trim() || "" };
  if (!record.employee || !record.stockCountId || !record.itemNumber) return toast("Employee, Stock Count ID, and Item Number are required.");
  safeUpsertArrayRecord(VARIANCE_RESEARCH_KEY, "varianceResearchLog", record, "variance_log_added");
  writeCycleAudit("variance_log_added", record, null, record);
  renderCycleProductionDashboard();
}

function saveHoldBatchLog() {
  const record = { id: createLocalId("hold"), date: $("holdDate")?.value || todayValue(), employee: $("holdEmployee")?.value || currentOperatorName(), batchId: $("holdBatchId")?.value.trim() || "", itemNumber: $("holdItem")?.value.trim() || "", binLocation: $("holdBin")?.value.trim() || "", issueType: $("holdIssue")?.value || "Other", status: $("holdStatus")?.value || "Open", actionTaken: $("holdAction")?.value.trim() || "", notes: $("holdNotes")?.value.trim() || "" };
  if (!record.employee || !record.batchId) return toast("Employee and Batch ID are required.");
  safeUpsertArrayRecord(HOLD_BATCH_KEY, "holdBatchLog", record, "hold_batch_added");
  writeCycleAudit("hold_batch_added", record, null, record);
  renderCycleProductionDashboard();
}

function saveHighRiskInventory() {
  const record = { id: createLocalId("risk"), dateAdded: $("riskDate")?.value || todayValue(), itemNumber: $("riskItem")?.value.trim() || "", binLocation: $("riskBin")?.value.trim() || "", aisle: $("riskAisle")?.value.trim() || "", riskType: $("riskType")?.value || "Other", priority: $("riskPriority")?.value || "Medium", notes: $("riskNotes")?.value.trim() || "", lastCountDate: $("riskLastCount")?.value || "", nextRecommendedCountDate: $("riskNextCount")?.value || "", status: $("riskStatus")?.value || "Active" };
  if (!record.itemNumber && !record.binLocation) return toast("Item Number or Bin Location is required.");
  safeUpsertArrayRecord(HIGH_RISK_KEY, "highRiskInventory", record, "high_risk_item_added");
  writeCycleAudit("high_risk_item_added", record, null, record);
  renderCycleProductionDashboard();
}

function clearProductionFilters() {
  ["prodFilterDate", "prodFilterStart", "prodFilterEnd", "prodFilterEmployee", "prodFilterRole", "prodFilterCountId", "prodFilterDelay", "prodFilterRootCause", "prodFilterFlag"].forEach((id) => {
    if ($(id)) $(id).value = "";
  });
  renderCycleProductionDashboard();
}

function filteredCycleTimers() {
  const date = $("prodFilterDate")?.value || "";
  const start = $("prodFilterStart")?.value || "";
  const end = $("prodFilterEnd")?.value || "";
  const employee = $("prodFilterEmployee")?.value || "";
  const countId = ($("prodFilterCountId")?.value || "").toLowerCase();
  const delay = $("prodFilterDelay")?.value || "";
  const flag = $("prodFilterFlag")?.value || "";
  return state.cycleTimers.filter((row) => {
    const rowDate = row.date || "";
    const hasDelay = !delay || (row.delayNotes || []).some((note) => note.reason === delay);
    const hasFlag = (row.flags || []).length > 0;
    const reviewed = (row.flags || []).some((f) => f.reviewed);
    return (!date || rowDate === date) && (!start || rowDate >= start) && (!end || rowDate <= end) && (!employee || row.employee === employee) && (!countId || String(row.stockCountId || "").toLowerCase().includes(countId)) && hasDelay && (!flag || (flag === "flagged" && hasFlag) || (flag === "reviewed" && reviewed) || (flag === "unreviewed" && hasFlag && !reviewed));
  });
}

function renderCycleProductionDashboard() {
  reloadCycleProductionState();
  populateProductionFilterOptions();
  syncSupervisorControls();
  const rows = filteredCycleTimers();
  const finishedRows = rows.filter((row) => ["finished", "supervisor_adjusted"].includes(row.timing?.status));
  const today = todayValue();
  const weekStart = getWeekStart(today);
  const dailyLines = finishedRows.filter((row) => row.date === today).reduce((sum, row) => sum + Number(row.lineCount || 0), 0);
  const weeklyLines = finishedRows.filter((row) => row.date >= weekStart).reduce((sum, row) => sum + Number(row.lineCount || 0), 0);
  const totalMinutes = finishedRows.reduce((sum, row) => sum + Number(row.timing?.activeMinutes || row.timing?.totalElapsedMinutes || 0), 0);
  const totalLines = finishedRows.reduce((sum, row) => sum + Number(row.lineCount || 0), 0);
  setText("dailyProductionLines", dailyLines);
  setText("weeklyProductionLines", weeklyLines);
  setText("packetsCompleted", finishedRows.length);
  setText("countsPerHour", totalMinutes ? Math.round(totalLines / totalMinutes * 60) : 0);
  setText("goalPercent", `${Math.round(dailyLines / DAILY_COUNT_GOAL * 100)}%`);
  setText("flaggedRecords", rows.filter((row) => (row.flags || []).length).length);
  renderRootCauseSummary();
  renderFlaggedRecords(rows);
  renderDelayReviewList(rows);
  renderProductionRecords(rows);
}

function populateProductionFilterOptions() {
  populateSimpleSelect("prodFilterEmployee", state.employees.filter((e) => e.active).map((e) => e.name), "All");
}

function populateSimpleSelect(id, values, blankLabel = "Select") {
  const select = $(id);
  if (!select) return;
  const current = select.value;
  select.innerHTML = `<option value="">${blankLabel}</option>`;
  [...new Set(values.filter(Boolean))].sort().forEach((value) => {
    select.insertAdjacentHTML("beforeend", `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`);
  });
  select.value = current;
}

function renderRootCauseSummary() {
  const rootCauses = {};
  state.varianceResearchLog.forEach((row) => {
    rootCauses[row.rootCause || "Unknown"] = (rootCauses[row.rootCause || "Unknown"] || 0) + 1;
  });
  renderSummaryList("rootCauseSummary", Object.entries(rootCauses).map(([label, count]) => ({ label, value: `${count}` })), "No root causes logged.");
}

function renderFlaggedRecords(rows) {
  const flagged = rows.flatMap((row) => (row.flags || []).map((flag) => ({ label: `${row.employee} / ${row.stockCountId}`, value: `${flag.severity}: ${flag.message}` })));
  renderSummaryList("flaggedRecordList", flagged, "No flagged records.");
}

function renderDelayReviewList(rows) {
  const el = $("delayReviewList");
  if (!el) return;
  const notes = rows.flatMap((row) => (row.delayNotes || [])
    .filter((note) => note.approvalStatus === "pending")
    .map((note) => ({ row, note })));
  if (!notes.length) {
    el.innerHTML = '<div class="empty-state">No pending delay notes.</div>';
    return;
  }
  el.innerHTML = notes.map(({ row, note }) => `
    <div class="summary-row">
      <strong>${escapeHtml(row.employee)} / ${escapeHtml(row.stockCountId)}</strong>
      <span>${escapeHtml(note.reason)}: ${escapeHtml(note.note || "No note")}</span>
      <div class="row-actions">
        <button class="delayReviewBtn" data-timer-id="${escapeHtml(row.id)}" data-delay-id="${escapeHtml(note.id)}" data-status="approved" type="button">Approve</button>
        <button class="delayReviewBtn danger" data-timer-id="${escapeHtml(row.id)}" data-delay-id="${escapeHtml(note.id)}" data-status="rejected" type="button">Reject</button>
      </div>
    </div>
  `).join("");
}

function reviewDelayNote(timerId, delayId, status) {
  if (!canResetTimer()) return toast("Only Supervisor/Admin can review delay notes.");
  const timer = state.cycleTimers.find((row) => row.id === timerId);
  if (!timer) return toast("Timer record not found.");
  const delayNotes = (timer.delayNotes || []).map((note) => {
    if (note.id !== delayId) return note;
    return {
      ...note,
      approvalStatus: status,
      reviewedBy: currentOperatorName(),
      reviewedAt: new Date().toISOString()
    };
  });
  const next = { ...timer, delayNotes };
  safeUpsertArrayRecord(CYCLE_TIMER_KEY, "cycleTimers", next, status === "approved" ? "delay_approved" : "delay_rejected");
  writeCycleAudit(status === "approved" ? "delay_approved" : "delay_rejected", next, timer, next);
  renderCycleProductionDashboard();
}

function renderProductionRecords(rows) {
  const items = rows.slice(0, 10).map((row) => ({ label: `${row.date || "-"} ${row.employee || "-"}`, value: `${row.stockCountId || "-"} / ${row.lineCount || 0} lines / ${row.timing?.status || "-"}` }));
  renderSummaryList("productionRecordList", items, "No production records.");
}

function renderSummaryList(id, rows, emptyText) {
  const el = $(id);
  if (!el) return;
  if (!rows.length) {
    el.innerHTML = `<div class="empty-state">${escapeHtml(emptyText)}</div>`;
    return;
  }
  el.innerHTML = rows.map((row) => `<div class="summary-row"><strong>${escapeHtml(row.label)}</strong><span>${escapeHtml(row.value)}</span></div>`).join("");
}

function setText(id, value) {
  if ($(id)) $(id).textContent = value;
}

function getWeekStart(dateText) {
  const date = new Date(`${dateText}T00:00:00`);
  const day = date.getDay();
  date.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
  return localDateKey(date);
}

function exportProductionCsv(type) {
  let rows = [];
  if (type === "daily") rows = filteredCycleTimers().filter((row) => row.date === todayValue());
  if (type === "weekly") rows = filteredCycleTimers().filter((row) => row.date >= getWeekStart(todayValue()));
  if (type === "employee") rows = employeeProductionRows(filteredCycleTimers());
  if (type === "delays") rows = delayReasonRows(filteredCycleTimers());
  if (type === "rootCauses") rows = state.varianceResearchLog;
  if (type === "creation") rows = state.countCreationLog;
  if (type === "variance") rows = state.varianceResearchLog;
  if (type === "holdBatch") rows = state.holdBatchLog;
  if (type === "highRisk") rows = state.highRiskInventory;
  if (type === "flags") rows = flagExportRows(filteredCycleTimers());
  if (type === "audit") {
    if (!canResetTimer()) return toast("Only Supervisor/Admin can export audit log.");
    rows = state.cycleAuditLog;
  }
  if (!rows.length) return toast("No production data to export.");
  downloadCsv(rows.map(flattenProductionRow), `cycle-${type}-${todayValue()}.csv`);
}

function employeeProductionRows(rows) {
  const map = {};
  rows.forEach((row) => {
    const key = row.employee || "Unknown";
    map[key] ||= { employee: key, countLinesCompleted: 0, packetsCompleted: 0, activeMinutes: 0, delayNotes: 0, varianceLines: 0 };
    map[key].countLinesCompleted += Number(row.lineCount || 0);
    map[key].packetsCompleted += ["finished", "supervisor_adjusted"].includes(row.timing?.status) ? 1 : 0;
    map[key].activeMinutes += Number(row.timing?.activeMinutes || row.timing?.totalElapsedMinutes || 0);
    map[key].delayNotes += (row.delayNotes || []).length;
    map[key].varianceLines += Number(row.varianceLines || 0);
  });
  return Object.values(map).map((row) => ({ ...row, countsPerHour: row.activeMinutes ? Math.round(row.countLinesCompleted / row.activeMinutes * 60) : 0, goalPercent: Math.round(row.countLinesCompleted / DAILY_COUNT_GOAL * 100) }));
}

function delayReasonRows(rows) {
  return rows.flatMap((row) => (row.delayNotes || []).map((note) => ({ stockCountId: row.stockCountId, employee: row.employee, date: row.date, ...note })));
}

function flagExportRows(rows) {
  return rows.flatMap((row) => (row.flags || []).map((flag) => ({ stockCountId: row.stockCountId, employee: row.employee, date: row.date, ...flag })));
}

function flattenProductionRow(row) {
  const out = { ...row };
  if (row.timing) {
    Object.entries(row.timing).forEach(([key, value]) => {
      out[`timing_${key}`] = typeof value === "object" ? JSON.stringify(value) : value;
    });
    delete out.timing;
  }
  if (Array.isArray(row.delayNotes)) out.delayNotes = JSON.stringify(row.delayNotes);
  if (Array.isArray(row.flags)) out.flags = JSON.stringify(row.flags);
  if (row.deviceInfo && typeof row.deviceInfo === "object") out.deviceInfo = JSON.stringify(row.deviceInfo);
  return out;
}

/* ---------------------------
   CLEAR / EXPORT
---------------------------- */

function clearRows(bodyId) {
  if (bodyId === "putawayBody") {
    buildPutawayRows();
    if ($("putWorker")) $("putWorker").value = "";
    if ($("putDate")) $("putDate").value = todayValue();
  }

  if (bodyId === "cycleBody") buildCycleRows();

  if (bodyId === "pickingBody") {
    buildPickingRows();

    if ($("pickFileUpload")) $("pickFileUpload").value = "";
    setUploadMessage("");
  }

  updatePutawayStats();
  updateCycleStats();
  updatePickingStats();
}

function exportCurrentPicking() {
  const rows = collectPickingLines();

  if (!rows.length) return toast("No current picking rows to export.");

  const orderNumber = $("pickOrder")?.value.trim() || "pick-ticket";

  const exportRows = rows.map((line) => ({
    transferNumber: orderNumber,
    item: line.item,
    description: line.description,
    fromSlot: line.fromSlot,
    requiredQty: line.requiredQty,
    availableQty: line.availableQty,
    pickedQty: line.pickedQty,
    remainingQty: line.remainingQty,
    uom: line.uom,
    status: line.status,
    notes: line.notes,
    timestamp: new Date().toISOString()
  }));

  downloadCsv(exportRows, `${orderNumber || "picking"}-${new Date().toISOString().slice(0, 10)}.csv`);
}

function exportCurrentCycle() {
  const rows = collectCycleLines();

  if (!rows.length) return toast("No current cycle count rows to export.");

  const countId = $("cycleId")?.value.trim() || "cycle-count";
  const exportRows = rows.map((line) => ({
    stockCountId: countId,
    item: line.item,
    description: line.description,
    location: line.location,
    systemQty: line.systemQty,
    countedQty: line.countedQty,
    variance: line.variance,
    reason: line.reason,
    done: line.done ? "Yes" : "No",
    itemStartedAt: line.itemStartedAt || "",
    itemFinishedAt: line.itemFinishedAt || "",
    itemMinutes: line.itemMinutes ?? "",
    itemDelayReason: line.itemDelayReason || "",
    itemDelayNotes: line.itemDelayNotes || "",
    timestamp: new Date().toISOString()
  }));

  downloadCsv(exportRows, `${countId}-${new Date().toISOString().slice(0, 10)}.csv`);
}

function exportCsv(type) {
  let rows = [];

  if (type === "putaway") rows = flattenSessions(state.putawayLogs, "putaway");
  if (type === "cycle") rows = flattenSessions(state.cycleSessions, "cycle");
  if (type === "picking") rows = flattenSessions(state.pickingSessions, "picking");
  if (type === "history") rows = state.activityLogs;

  if (!rows.length) return toast("No data to export.");

  downloadCsv(rows, `${type}-${new Date().toISOString().slice(0, 10)}.csv`);
}

function flattenSessions(sessions, type) {
  const out = [];

  sessions.forEach((session) => {
    const normalizedSession = type === "putaway" ? normalizePutawayRecord(session) : session;
    const lines = type === "putaway" ? putawayLinesWithGaps(normalizedSession.lines || []) : (normalizedSession.lines || []);
    lines.forEach((line) => {
      out.push({
        type,
        sessionDate: normalizedSession.workDate || normalizedSession.date,
        worker: line.employeeName || normalizedSession.employeeName || normalizedSession.worker || normalizedSession.counter || normalizedSession.picker,
        item: line.item || line.itemNumber || "",
        qty: line.qty ?? line.quantity ?? "",
        location: line.location || line.binLocation || "",
        submittedDate: line.submittedDate || normalizedSession.workDate || normalizedSession.date || "",
        submittedAt: line.submittedAt || "",
        submittedTime: line.submittedTime || "",
        gapMinutes: line.gapMinutes ?? "",
        possibleDowntime: line.possibleDowntime ? "Yes" : "",
        ...line
      });
    });
  });

  return out;
}

function downloadCsv(rows, filename) {
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));

  const csv = [
    headers,
    ...rows.map((r) => headers.map((h) => r[h] ?? ""))
  ]
    .map((row) =>
      row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")
    )
    .join("\n");

  const blob = new Blob([csv], { type: "text/csv" });

  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();

  URL.revokeObjectURL(a.href);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function toast(message) {
  const el = $("toast");

  if (!el) {
    alert(message);
    return;
  }

  el.textContent = message;
  el.classList.remove("hidden");

  setTimeout(() => {
    el.classList.add("hidden");
  }, 2500);
}
