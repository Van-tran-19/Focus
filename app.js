const STORAGE_KEY = "focusQuestState_v1";
const XP_PER_LEVEL = 250;
const XP_SESSION = 100;
const XP_DAILY = 25;

// --- Helpers ---
function getTodayStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function getRank(rating) {
  if (rating >= 9) return "S";
  if (rating >= 7) return "A";
  if (rating >= 5) return "B";
  return "C";
}

function formatTime(totalSeconds) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// --- Sound Effects (Web Audio API) ---
let audioCtx = null;
function unlockAudio() {
  if (!audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) audioCtx = new AudioContext();
  }
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume();
  }
}

function playTone(freq, duration = 0.15, type = "sine", delay = 0) {
  try {
    unlockAudio();
    if (!audioCtx) return;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime + delay);
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + delay + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(audioCtx.currentTime + delay);
    osc.stop(audioCtx.currentTime + delay + duration);
  } catch (_) {}
}

function playQuestSound() {
  playTone(587.33, 0.1, "triangle", 0);
  playTone(880, 0.18, "triangle", 0.08);
}

function playSessionDoneSound() {
  playTone(523.25, 0.15, "sine", 0);
  playTone(659.25, 0.15, "sine", 0.15);
  playTone(783.99, 0.25, "sine", 0.3);
  playTone(1046.5, 0.35, "sine", 0.45);
}

// --- State Management ---
const defaultState = {
  player: { totalXp: 0, streak: 0, lastActiveDate: null },
  settings: { focusMinutes: 60, breakMinutes: 10 },
  lastResetDate: getTodayStr(),
  goals: [],
  dailies: [],
  sessions: []
};

let state = loadState();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(defaultState);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(defaultState),
      ...parsed,
      player: { ...defaultState.player, ...(parsed.player || {}) },
      settings: { ...defaultState.settings, ...(parsed.settings || {}) },
      goals: Array.isArray(parsed.goals) ? parsed.goals : [],
      dailies: Array.isArray(parsed.dailies) ? parsed.dailies : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : []
    };
  } catch {
    return structuredClone(defaultState);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function checkMidnightReset() {
  const today = getTodayStr();
  if (state.lastResetDate !== today) {
    state.dailies.forEach((d) => (d.doneToday = false));
    state.lastResetDate = today;

    if (state.player.lastActiveDate) {
      const last = new Date(state.player.lastActiveDate + "T00:00:00");
      const now = new Date(today + "T00:00:00");
      const diffDays = Math.round((now - last) / 86400000);
      if (diffDays > 1) state.player.streak = 0;
    }
    saveState();
  }
}

function registerActivityToday() {
  const today = getTodayStr();
  if (state.player.lastActiveDate === today) return;

  if (state.player.lastActiveDate) {
    const last = new Date(state.player.lastActiveDate + "T00:00:00");
    const now = new Date(today + "T00:00:00");
    const diffDays = Math.round((now - last) / 86400000);
    state.player.streak = diffDays === 1 ? state.player.streak + 1 : 1;
  } else {
    state.player.streak = 1;
  }
  state.player.lastActiveDate = today;
}

function addXp(amount) {
  state.player.totalXp = Math.max(0, state.player.totalXp + amount);
  saveState();
  renderHud();
}

// --- Timer State ---
let timerMode = "focus"; // "focus" | "break"
let totalDuration = 60 * 60;
let remainingSeconds = 60 * 60;
let timerInterval = null;
let endTimeMs = null;
let pendingSessionMinutes = 60;
let selectedRating = 8;
let statsChart = null;

// --- DOM References ---
const els = {
  levelBadge: document.getElementById("level-badge"),
  xpText: document.getElementById("xp-text"),
  xpBar: document.getElementById("xp-bar"),
  streakCount: document.getElementById("streak-count"),
  exportBtn: document.getElementById("export-btn"),
  importInput: document.getElementById("import-input"),

  modeFocus: document.getElementById("mode-focus"),
  modeBreak: document.getElementById("mode-break"),
  focusMinutesInput: document.getElementById("focus-minutes-input"),
  breakMinutesInput: document.getElementById("break-minutes-input"),
  timerDisplay: document.getElementById("timer-display"),
  timerProgress: document.getElementById("timer-progress"),
  activeGoalSelect: document.getElementById("active-goal-select"),
  startPauseBtn: document.getElementById("start-pause-btn"),
  resetBtn: document.getElementById("reset-btn"),
  finishEarlyBtn: document.getElementById("finish-early-btn"),

  todayHours: document.getElementById("today-hours"),
  todayRating: document.getElementById("today-rating"),
  todaySessions: document.getElementById("today-sessions"),

  toggleGoalForm: document.getElementById("toggle-goal-form"),
  goalForm: document.getElementById("goal-form"),
  goalTitle: document.getElementById("goal-title"),
  goalDeadline: document.getElementById("goal-deadline"),
  goalHours: document.getElementById("goal-hours"),
  goalsList: document.getElementById("goals-list"),

  dailiesProgress: document.getElementById("dailies-progress"),
  dailyForm: document.getElementById("daily-form"),
  dailyTitle: document.getElementById("daily-title"),
  dailiesList: document.getElementById("dailies-list"),

  statsChartCanvas: document.getElementById("stats-chart"),
  sessionsLog: document.getElementById("sessions-log"),

  ratingModal: document.getElementById("rating-modal"),
  ratingGrid: document.getElementById("rating-grid"),
  rankBadge: document.getElementById("rank-badge"),
  submitRatingBtn: document.getElementById("submit-rating-btn")
};

// --- Timer Logic (Anti-drift avec Date.now()) ---
function getFocusSeconds() {
  return (state.settings?.focusMinutes || 60) * 60;
}

function getBreakSeconds() {
  return (state.settings?.breakMinutes || 10) * 60;
}

function syncDurationUI() {
  const f = state.settings.focusMinutes;
  const b = state.settings.breakMinutes;
  els.focusMinutesInput.value = f;
  els.breakMinutesInput.value = b;
  els.modeFocus.textContent = `⚔️ Focus (${f}m)`;
  els.modeBreak.textContent = `🏕️ Rest (${b}m)`;
  els.submitRatingBtn.textContent = `Claim XP & Start ${b}m Rest`;
}

function setMode(mode) {
  stopTimer();
  timerMode = mode;
  totalDuration = mode === "focus" ? getFocusSeconds() : getBreakSeconds();
  remainingSeconds = totalDuration;

  els.modeFocus.classList.toggle("active", mode === "focus");
  els.modeBreak.classList.toggle("active", mode === "break");
  els.finishEarlyBtn.style.display = mode === "focus" ? "" : "none";
  updateTimerUI();
}

function startTimer() {
  unlockAudio();
  if (timerInterval) return;

  endTimeMs = Date.now() + remainingSeconds * 1000;
  els.startPauseBtn.textContent = "Pause";

  timerInterval = setInterval(() => {
    remainingSeconds = Math.max(0, (endTimeMs - Date.now()) / 1000);
    updateTimerUI();

    if (remainingSeconds <= 0) {
      handleTimerComplete();
    }
  }, 250);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  endTimeMs = null;
  els.startPauseBtn.textContent =
    remainingSeconds < totalDuration && remainingSeconds > 0
      ? "Resume"
      : timerMode === "focus"
      ? "Start Session"
      : "Start Rest";
}

function resetTimer() {
  stopTimer();
  remainingSeconds = totalDuration;
  updateTimerUI();
  els.startPauseBtn.textContent = timerMode === "focus" ? "Start Session" : "Start Rest";
}

function updateTimerUI() {
  const formatted = formatTime(remainingSeconds);
  els.timerDisplay.textContent = formatted;
  document.title = timerInterval ? `${formatted} — Focus Quest` : "Focus Quest";

  const pct = totalDuration > 0 ? (remainingSeconds / totalDuration) * 100 : 0;
  els.timerProgress.style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

function handleTimerComplete() {
  stopTimer();
  if (timerMode === "focus") {
    playSessionDoneSound();
    pendingSessionMinutes = state.settings.focusMinutes;
    openRatingModal();
  } else {
    playQuestSound();
    setMode("focus");
  }
}

function finishEarly() {
  if (timerMode !== "focus") return;
  stopTimer();
  const elapsedMinutes = Math.max(1, Math.round((totalDuration - remainingSeconds) / 60));
  pendingSessionMinutes = elapsedMinutes;
  playSessionDoneSound();
  openRatingModal();
}

function handleDurationChange() {
  const f = Math.max(1, Math.min(180, Number(els.focusMinutesInput.value) || 60));
  const b = Math.max(1, Math.min(60, Number(els.breakMinutesInput.value) || 10));
  state.settings.focusMinutes = f;
  state.settings.breakMinutes = b;
  saveState();
  syncDurationUI();

  if (!timerInterval) {
    setMode(timerMode);
  }
}

// --- Rating Modal ---
function buildRatingGrid() {
  els.ratingGrid.innerHTML = "";
  for (let i = 1; i <= 10; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `rating-btn${i === selectedRating ? " active" : ""}`;
    btn.textContent = i;
    btn.addEventListener("click", () => {
      selectedRating = i;
      updateRatingUI();
    });
    els.ratingGrid.appendChild(btn);
  }
  updateRatingUI();
}

function updateRatingUI() {
  els.ratingGrid.querySelectorAll(".rating-btn").forEach((btn, idx) => {
    btn.classList.toggle("active", idx + 1 === selectedRating);
  });
  const rank = getRank(selectedRating);
  els.rankBadge.textContent = rank;
  els.rankBadge.className = `rank-badge rank-${rank}`;
}

function openRatingModal() {
  selectedRating = 8;
  updateRatingUI();
  els.ratingModal.classList.remove("hidden");
}

function closeRatingModal() {
  els.ratingModal.classList.add("hidden");
}

function submitSessionRating() {
  const goalId = els.activeGoalSelect.value || null;
  const goal = state.goals.find((g) => g.id === goalId);

  const session = {
    id: generateId(),
    date: getTodayStr(),
    timestamp: Date.now(),
    durationMinutes: pendingSessionMinutes,
    rating: selectedRating,
    rank: getRank(selectedRating),
    goalId: goal ? goal.id : null,
    goalTitle: goal ? goal.title : "Free Focus"
  };

  state.sessions.unshift(session);

  if (goal) {
    goal.loggedMinutes = (goal.loggedMinutes || 0) + pendingSessionMinutes;
  }

  registerActivityToday();
  addXp(XP_SESSION);
  saveState();
  closeRatingModal();
  renderAll();

  setMode("break");
  startTimer();
}

// --- Rendering ---
function renderHud() {
  const level = Math.floor(state.player.totalXp / XP_PER_LEVEL) + 1;
  const currentLevelXp = state.player.totalXp % XP_PER_LEVEL;
  const pct = (currentLevelXp / XP_PER_LEVEL) * 100;

  els.levelBadge.textContent = `LVL ${level}`;
  els.xpText.textContent = `${currentLevelXp} / ${XP_PER_LEVEL} XP`;
  els.xpBar.style.width = `${pct}%`;
  els.streakCount.textContent = state.player.streak;
}

function renderTodaySummary() {
  const today = getTodayStr();
  const todaySessions = state.sessions.filter((s) => s.date === today);
  const totalMins = todaySessions.reduce((acc, s) => acc + (s.durationMinutes || 0), 0);
  const avgRating = todaySessions.length
    ? (todaySessions.reduce((acc, s) => acc + s.rating, 0) / todaySessions.length).toFixed(1)
    : "—";

  els.todayHours.textContent = `${(totalMins / 60).toFixed(1)}h`;
  els.todayRating.textContent = avgRating === "—" ? "—" : `${avgRating}/10`;
  els.todaySessions.textContent = todaySessions.length;
}

function renderGoals() {
  const selectedVal = els.activeGoalSelect.value;
  els.activeGoalSelect.innerHTML = `<option value="">— Free Focus (No Boss) —</option>`;

  if (state.goals.length === 0) {
    els.goalsList.innerHTML = `<p class="muted-text">No active bosses. Spawn one above!</p>`;
    return;
  }

  els.goalsList.innerHTML = "";
  const todayMs = new Date(getTodayStr() + "T00:00:00").getTime();

  state.goals.forEach((goal) => {
    if (!goal.completed) {
      const opt = document.createElement("option");
      opt.value = goal.id;
      opt.textContent = goal.title;
      els.activeGoalSelect.appendChild(opt);
    }

    const deadlineMs = new Date(goal.deadline + "T00:00:00").getTime();
    const daysLeft = Math.ceil((deadlineMs - todayMs) / 86400000);
    const daysLabel =
      daysLeft < 0 ? `${Math.abs(daysLeft)}d overdue` : daysLeft === 0 ? "Due today" : `${daysLeft}d left`;

    const loggedHrs = ((goal.loggedMinutes || 0) / 60).toFixed(1);
    const pct = goal.targetHours ? Math.min(100, ((goal.loggedMinutes || 0) / (goal.targetHours * 60)) * 100) : 0;

    const item = document.createElement("div");
    item.className = `item-card goal-item${goal.completed ? " completed" : ""}`;
    item.innerHTML = `
      <div class="item-main">
        <div class="item-header">
          <strong>${escapeHtml(goal.title)}</strong>
          <span class="muted-text">${daysLabel}</span>
        </div>
        <div class="muted-text" style="font-size: 0.85em;">
          ${loggedHrs}h${goal.targetHours ? ` / ${goal.targetHours}h` : " logged"}
        </div>
        ${
          goal.targetHours
            ? `<div class="bar-track" style="margin-top:6px;"><div class="bar-fill" style="width:${pct}%"></div></div>`
            : ""
        }
      </div>
      <div class="item-actions">
        <button class="btn-small" data-action="toggle-goal" data-id="${goal.id}" title="Complete">
          ${goal.completed ? "↩" : "✓"}
        </button>
        <button class="btn-ghost" data-action="delete-goal" data-id="${goal.id}" title="Delete">✕</button>
      </div>
    `;
    els.goalsList.appendChild(item);
  });

  if ([...els.activeGoalSelect.options].some((o) => o.value === selectedVal)) {
    els.activeGoalSelect.value = selectedVal;
  }
}

function renderDailies() {
  const doneCount = state.dailies.filter((d) => d.doneToday).length;
  els.dailiesProgress.textContent = `${doneCount} / ${state.dailies.length}`;

  if (state.dailies.length === 0) {
    els.dailiesList.innerHTML = `<p class="muted-text">No daily quests yet.</p>`;
    return;
  }

  els.dailiesList.innerHTML = "";
  state.dailies.forEach((daily) => {
    const item = document.createElement("div");
    item.className = `item-card daily-item${daily.doneToday ? " completed" : ""}`;
    item.innerHTML = `
      <label class="daily-label" style="display:flex;align-items:center;gap:8px;cursor:pointer;flex:1;">
        <input type="checkbox" data-action="toggle-daily" data-id="${daily.id}" ${daily.doneToday ? "checked" : ""} />
        <span>${escapeHtml(daily.title)}</span>
      </label>
      <button class="btn-ghost" data-action="delete-daily" data-id="${daily.id}" title="Delete">✕</button>
    `;
    els.dailiesList.appendChild(item);
  });
}

function renderSessionsLog() {
  const recent = state.sessions.slice(0, 10);
  if (recent.length === 0) {
    els.sessionsLog.innerHTML = `<p class="muted-text">No sessions logged yet. Start your first battle!</p>`;
    return;
  }

  els.sessionsLog.innerHTML = recent
    .map(
      (s) => `
      <div class="session-row">
        <div>
          <strong>${escapeHtml(s.goalTitle || "Free Focus")}</strong>
          <span class="muted-text"> • ${s.date} • ${s.durationMinutes}m</span>
        </div>
        <span class="rank-badge rank-${s.rank}">${s.rank} (${s.rating}/10)</span>
      </div>
    `
    )
    .join("");
}

function renderChart() {
  if (typeof Chart === "undefined" || !els.statsChartCanvas) return;

  const labels = [];
  const hoursData = [];
  const ratingData = [];

  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const dateStr = getTodayStr(d);
    labels.push(d.toLocaleDateString("en-US", { weekday: "short", day: "numeric" }));

    const daySessions = state.sessions.filter((s) => s.date === dateStr);
    const totalHours = daySessions.reduce((acc, s) => acc + (s.durationMinutes || 0), 0) / 60;
    const avgRating = daySessions.length
      ? daySessions.reduce((acc, s) => acc + s.rating, 0) / daySessions.length
      : null;

    hoursData.push(Number(totalHours.toFixed(2)));
    ratingData.push(avgRating !== null ? Number(avgRating.toFixed(1)) : null);
  }

  if (statsChart) statsChart.destroy();

  statsChart = new Chart(els.statsChartCanvas, {
    data: {
      labels,
      datasets: [
        {
          type: "bar",
          label: "Hours Focused",
          data: hoursData,
          backgroundColor: "rgba(99, 102, 241, 0.7)",
          borderRadius: 6,
          yAxisID: "y"
        },
        {
          type: "line",
          label: "Avg Rating (/10)",
          data: ratingData,
          borderColor: "#f59e0b",
          backgroundColor: "#f59e0b",
          tension: 0.3,
          spanGaps: true,
          yAxisID: "y1"
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { beginAtZero: true, position: "left", title: { display: true, text: "Hours" } },
        y1: { beginAtZero: true, max: 10, position: "right", grid: { drawOnChartArea: false }, title: { display: true, text: "Rating" } }
      }
    }
  });
}

function renderAll() {
  renderHud();
  renderTodaySummary();
  renderGoals();
  renderDailies();
  renderSessionsLog();
  renderChart();
}

// --- Event Listeners ---
els.modeFocus.addEventListener("click", () => setMode("focus"));
els.modeBreak.addEventListener("click", () => setMode("break"));
els.focusMinutesInput.addEventListener("change", handleDurationChange);
els.breakMinutesInput.addEventListener("change", handleDurationChange);
els.startPauseBtn.addEventListener("click", () => (timerInterval ? stopTimer() : startTimer()));
els.resetBtn.addEventListener("click", resetTimer);
els.finishEarlyBtn.addEventListener("click", finishEarly);
els.submitRatingBtn.addEventListener("click", submitSessionRating);

// Goals
els.toggleGoalForm.addEventListener("click", () => {
  els.goalForm.classList.toggle("hidden");
});

els.goalForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const title = els.goalTitle.value.trim();
  const deadline = els.goalDeadline.value;
  const targetHours = els.goalHours.value ? Number(els.goalHours.value) : null;
  if (!title || !deadline) return;

  state.goals.push({
    id: generateId(),
    title,
    deadline,
    targetHours,
    loggedMinutes: 0,
    completed: false
  });

  saveState();
  els.goalForm.reset();
  els.goalForm.classList.add("hidden");
  renderGoals();
});

els.goalsList.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const { action, id } = btn.dataset;

  if (action === "toggle-goal") {
    const goal = state.goals.find((g) => g.id === id);
    if (goal) {
      goal.completed = !goal.completed;
      if (goal.completed) playQuestSound();
      saveState();
      renderGoals();
    }
  } else if (action === "delete-goal") {
    state.goals = state.goals.filter((g) => g.id !== id);
    saveState();
    renderGoals();
  }
});

// Dailies
els.dailyForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const title = els.dailyTitle.value.trim();
  if (!title) return;

  state.dailies.push({ id: generateId(), title, doneToday: false });
  saveState();
  els.dailyForm.reset();
  renderDailies();
});

els.dailiesList.addEventListener("change", (e) => {
  if (e.target.dataset.action !== "toggle-daily") return;
  const daily = state.dailies.find((d) => d.id === e.target.dataset.id);
  if (!daily) return;

  daily.doneToday = e.target.checked;
  if (daily.doneToday) {
    playQuestSound();
    registerActivityToday();
    addXp(XP_DAILY);
  } else {
    addXp(-XP_DAILY);
  }
  saveState();
  renderDailies();
});

els.dailiesList.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-action='delete-daily']");
  if (!btn) return;
  state.dailies = state.dailies.filter((d) => d.id !== btn.dataset.id);
  saveState();
  renderDailies();
});

// Export / Import JSON
els.exportBtn.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `focus-quest-backup-${getTodayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

els.importInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = JSON.parse(reader.result);
      state = {
        ...structuredClone(defaultState),
        ...imported,
        player: { ...defaultState.player, ...(imported.player || {}) },
        settings: { ...defaultState.settings, ...(imported.settings || {}) },
        goals: Array.isArray(imported.goals) ? imported.goals : [],
        dailies: Array.isArray(imported.dailies) ? imported.dailies : [],
        sessions: Array.isArray(imported.sessions) ? imported.sessions : []
      };
      saveState();
      syncDurationUI();
      if (!timerInterval) setMode(timerMode);
      renderAll();
    } catch {
      alert("Invalid JSON backup file.");
    }
    e.target.value = "";
  };
  reader.readAsText(file);
});

// --- Init ---
checkMidnightReset();
buildRatingGrid();
syncDurationUI();
setMode("focus");
renderAll();
setInterval(() => {
  checkMidnightReset();
  renderDailies();
  renderHud();
}, 60000);
