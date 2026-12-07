const STORAGE_KEY = "focusQuestState_v1";
const FOCUS_SECONDS = 60 * 60; // 60 minutes
const BREAK_SECONDS = 10 * 60; // 10 minutes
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
  return str.replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function getRank(rating) {
  if (rating >= 9) return "S";
  if (rating >= 7) return "A";
  if (rating >= 5) return "B";
  return "C";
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
    return { ...structuredClone(defaultState), ...JSON.parse(raw) };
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

    // Reset streak if more than 1 day missed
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

// --- Timer Logic (Timestamp-based for accuracy) ---
let mode = "focus"; // "focus" | "break"
let totalSeconds = FOCUS_SECONDS;
let remainingMs = FOCUS_SECONDS * 1000;
let endTime = null;
let timerInterval = null;
let selectedRating = 8;

const timerDisplay = document.getElementById("timer-display");
const timerProgress = document.getElementById("timer-progress");
const startPauseBtn = document.getElementById("start-pause-btn");
const modeFocusBtn = document.getElementById("mode-focus");
const modeBreakBtn = document.getElementById("mode-break");

function formatTime(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function updateTimerUI() {
  const formatted = formatTime(remainingMs);
  timerDisplay.textContent = formatted;
  const pct = Math.max(0, Math.min(100, (remainingMs / (totalSeconds * 1000)) * 100));
  timerProgress.style.width = `${pct}%`;
  document.title = timerInterval ? `${formatted} — Focus Quest` : "Focus Quest";
}

function switchMode(newMode) {
  pauseTimer();
  mode = newMode;
  totalSeconds = mode === "focus" ? FOCUS_SECONDS : BREAK_SECONDS;
  remainingMs = totalSeconds * 1000;
  modeFocusBtn.classList.toggle("active", mode === "focus");
  modeBreakBtn.classList.toggle("active", mode === "break");
  startPauseBtn.textContent = mode === "focus" ? "Start Session" : "Start Rest";
  updateTimerUI();
}

function startTimer() {
  unlockAudio();
  if (timerInterval) return;
  endTime = Date.now() + remainingMs;
  startPauseBtn.textContent = "Pause";

  timerInterval = setInterval(() => {
    remainingMs = endTime - Date.now();
    if (remainingMs <= 0) {
      remainingMs = 0;
      pauseTimer();
      updateTimerUI();
      handleTimerComplete();
    } else {
      updateTimerUI();
    }
  }, 250);
  updateTimerUI();
}

function pauseTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
    remainingMs = Math.max(0, endTime - Date.now());
  }
  startPauseBtn.textContent = remainingMs < totalSeconds * 1000 ? "Resume" : (mode === "focus" ? "Start Session" : "Start Rest");
  document.title = "Focus Quest";
}

function handleTimerComplete() {
  playSessionDoneSound();
  if (mode === "focus") {
    openRatingModal();
  } else {
    alert("Rest complete! Ready for the next focus block?");
    switchMode("focus");
  }
}

startPauseBtn.addEventListener("click", () => {
  if (timerInterval) pauseTimer();
  else startTimer();
});

document.getElementById("reset-btn").addEventListener("click", () => switchMode(mode));
modeFocusBtn.addEventListener("click", () => switchMode("focus"));
modeBreakBtn.addEventListener("click", () => switchMode("break"));

document.getElementById("finish-early-btn").addEventListener("click", () => {
  if (mode !== "focus") return;
  pauseTimer();
  openRatingModal();
});

// --- Rating Modal ---
const ratingModal = document.getElementById("rating-modal");
const ratingGrid = document.getElementById("rating-grid");
const rankBadge = document.getElementById("rank-badge");

function buildRatingButtons() {
  ratingGrid.innerHTML = "";
  for (let i = 1; i <= 10; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `rate-btn ${i === selectedRating ? "selected" : ""}`;
    btn.textContent = i;
    btn.addEventListener("click", () => {
      selectedRating = i;
      updateRatingSelection();
    });
    ratingGrid.appendChild(btn);
  }
}

function updateRatingSelection() {
  document.querySelectorAll(".rate-btn").forEach((btn, idx) => {
    btn.classList.toggle("selected", idx + 1 === selectedRating);
  });
  const rank = getRank(selectedRating);
  rankBadge.textContent = rank;
  rankBadge.className = `rank-badge rank-${rank}`;
}

function openRatingModal() {
  selectedRating = 8;
  buildRatingButtons();
  updateRatingSelection();
  ratingModal.classList.remove("hidden");
}

document.getElementById("submit-rating-btn").addEventListener("click", () => {
  const goalId = document.getElementById("active-goal-select").value;
  const rank = getRank(selectedRating);

  state.sessions.unshift({
    id: Date.now(),
    date: getTodayStr(),
    durationMin: 60,
    rating: selectedRating,
    rank,
    goalId: goalId || null
  });

  if (goalId) {
    const goal = state.goals.find((g) => String(g.id) === String(goalId));
    if (goal) goal.completedHours = Number((goal.completedHours + 1).toFixed(2));
  }

  registerActivityToday();
  addXp(XP_SESSION);
  saveState();
  playQuestSound();

  ratingModal.classList.add("hidden");
  renderAll();
  switchMode("break");
  startTimer();
});

// --- Goals (Bosses) ---
const goalForm = document.getElementById("goal-form");
document.getElementById("toggle-goal-form").addEventListener("click", () => {
  goalForm.classList.toggle("hidden");
});

goalForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const title = document.getElementById("goal-title").value.trim();
  const deadline = document.getElementById("goal-deadline").value;
  const targetHours = parseFloat(document.getElementById("goal-hours").value);
  if (!title || !deadline || !targetHours) return;

  state.goals.push({
    id: Date.now(),
    title,
    deadline,
    targetHours,
    completedHours: 0
  });

  saveState();
  goalForm.reset();
  goalForm.classList.add("hidden");
  renderGoals();
});

function deleteGoal(id) {
  state.goals = state.goals.filter((g) => g.id !== id);
  saveState();
  renderGoals();
}

// --- Daily Quests ---
document.getElementById("daily-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("daily-title");
  const title = input.value.trim();
  if (!title) return;

  state.dailies.push({ id: Date.now(), title, doneToday: false });
  saveState();
  input.value = "";
  renderDailies();
});

function toggleDaily(id) {
  const daily = state.dailies.find((d) => d.id === id);
  if (!daily) return;
  daily.doneToday = !daily.doneToday;

  if (daily.doneToday) {
    registerActivityToday();
    addXp(XP_DAILY);
    playQuestSound();
  } else {
    addXp(-XP_DAILY);
  }
  saveState();
  renderDailies();
}

function deleteDaily(id) {
  state.dailies = state.dailies.filter((d) => d.id !== id);
  saveState();
  renderDailies();
}

// --- Rendering ---
function renderHud() {
  const level = Math.floor(state.player.totalXp / XP_PER_LEVEL) + 1;
  const currentXp = state.player.totalXp % XP_PER_LEVEL;
  document.getElementById("level-badge").textContent = `LVL ${level}`;
  document.getElementById("xp-text").textContent = `${currentXp} / ${XP_PER_LEVEL} XP`;
  document.getElementById("xp-bar").style.width = `${(currentXp / XP_PER_LEVEL) * 100}%`;
  document.getElementById("streak-count").textContent = state.player.streak;
}

function renderGoals() {
  const list = document.getElementById("goals-list");
  const select = document.getElementById("active-goal-select");
  const previousSelected = select.value;

  select.innerHTML = `<option value="">— Free Focus (No Boss) —</option>`;

  if (state.goals.length === 0) {
    list.innerHTML = `<div class="empty-state">No active bosses. Add a goal to start!</div>`;
    return;
  }

  const today = new Date(getTodayStr() + "T00:00:00");
  list.innerHTML = "";

  state.goals.forEach((g) => {
    const deadlineDate = new Date(g.deadline + "T00:00:00");
    const daysLeft = Math.ceil((deadlineDate - today) / 86400000);
    const remainingHp = Math.max(0, g.targetHours - g.completedHours);
    const hpPct = Math.max(0, Math.min(100, (remainingHp / g.targetHours) * 100));
    const defeated = remainingHp === 0;

    // Populate dropdown
    if (!defeated) {
      const opt = document.createElement("option");
      opt.value = g.id;
      opt.textContent = `${g.title} (${remainingHp}h HP left)`;
      select.appendChild(opt);
    }

    let badgeText = `${daysLeft}d left`;
    let badgeClass = "";
    if (defeated) {
      badgeText = "DEFEATED";
      badgeClass = "defeated";
    } else if (daysLeft < 0) {
      badgeText = `${Math.abs(daysLeft)}d overdue`;
      badgeClass = "urgent";
    } else if (daysLeft <= 3) {
      badgeClass = "urgent";
    }

    const div = document.createElement("div");
    div.className = "goal-item";
    div.innerHTML = `
      <div class="goal-top">
        <span class="goal-title">${escapeHtml(g.title)}</span>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="days-badge ${badgeClass}">${badgeText}</span>
          <button class="delete-btn" title="Delete">✕</button>
        </div>
      </div>
      <div class="bar-track">
        <div class="bar-fill hp-fill" style="width: ${hpPct}%"></div>
      </div>
      <div class="goal-meta">
        <span>HP: ${remainingHp}h / ${g.targetHours}h</span>
        <span>Due ${g.deadline}</span>
      </div>
    `;
    div.querySelector(".delete-btn").addEventListener("click", () => deleteGoal(g.id));
    list.appendChild(div);
  });

  select.value = previousSelected;
}

function renderDailies() {
  const list = document.getElementById("dailies-list");
  const doneCount = state.dailies.filter((d) => d.doneToday).length;
  document.getElementById("dailies-progress").textContent = `${doneCount} / ${state.dailies.length}`;

  if (state.dailies.length === 0) {
    list.innerHTML = `<div class="empty-state">Add your recurring daily tasks above.</div>`;
    return;
  }

  list.innerHTML = "";
  state.dailies.forEach((d) => {
    const div = document.createElement("div");
    div.className = `daily-item ${d.doneToday ? "done" : ""}`;
    div.innerHTML = `
      <label class="daily-left">
        <input type="checkbox" ${d.doneToday ? "checked" : ""} />
        <span class="daily-text">${escapeHtml(d.title)}</span>
      </label>
      <button class="delete-btn" title="Delete">✕</button>
    `;
    div.querySelector("input").addEventListener("change", () => toggleDaily(d.id));
    div.querySelector(".delete-btn").addEventListener("click", () => deleteDaily(d.id));
    list.appendChild(div);
  });
}

let statsChart = null;
function renderStats() {
  const today = getTodayStr();
  const todaySessions = state.sessions.filter((s) => s.date === today);
  const todayHours = todaySessions.reduce((sum, s) => sum + s.durationMin / 60, 0);
  const todayAvg = todaySessions.length
    ? (todaySessions.reduce((sum, s) => sum + s.rating, 0) / todaySessions.length).toFixed(1)
    : "—";

  document.getElementById("today-hours").textContent = `${todayHours.toFixed(1)}h`;
  document.getElementById("today-rating").textContent = todayAvg === "—" ? "—" : `${todayAvg}/10`;
  document.getElementById("today-sessions").textContent = todaySessions.length;

  // Recent 5 sessions
  const logEl = document.getElementById("sessions-log");
  const recent = state.sessions.slice(0, 5);
  if (recent.length === 0) {
    logEl.innerHTML = `<div class="empty-state">Complete a 60m session to see your combat log.</div>`;
  } else {
    logEl.innerHTML = recent.map((s) => {
      const goal = state.goals.find((g) => String(g.id) === String(s.goalId));
      const label = goal ? escapeHtml(goal.title) : "Free Focus";
      return `
        <div class="session-row">
          <span><strong>${s.date}</strong> · ${label}</span>
          <span>
            ${s.rating}/10 <span class="rank-badge rank-${s.rank}">${s.rank}</span>
          </span>
        </div>
      `;
    }).join("");
  }

  // Build 7-day chart data
  const labels = [];
  const hoursData = [];
  const ratingData = [];

  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = getTodayStr(d);
    labels.push(d.toLocaleDateString("en-US", { weekday: "short" }));

    const daySessions = state.sessions.filter((s) => s.date === key);
    const hrs = daySessions.reduce((sum, s) => sum + s.durationMin / 60, 0);
    const avg = daySessions.length
      ? Number((daySessions.reduce((sum, s) => sum + s.rating, 0) / daySessions.length).toFixed(1))
      : null;

    hoursData.push(hrs);
    ratingData.push(avg);
  }

  const ctx = document.getElementById("stats-chart").getContext("2d");
  if (statsChart) statsChart.destroy();

  statsChart = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Hours Worked",
          data: hoursData,
          backgroundColor: "rgba(99, 102, 241, 0.7)",
          borderRadius: 6,
          yAxisID: "y"
        },
        {
          label: "Avg Rating (/10)",
          data: ratingData,
          type: "line",
          borderColor: "#10b981",
          backgroundColor: "#10b981",
          tension: 0.3,
          spanGaps: true,
          yAxisID: "y1"
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: "#e2e8f0" } }
      },
      scales: {
        x: { ticks: { color: "#8b9bb4" }, grid: { display: false } },
        y: {
          position: "left",
          beginAtZero: true,
          suggestedMax: 5,
          ticks: { color: "#8b9bb4" },
          grid: { color: "rgba(255,255,255,0.05)" }
        },
        y1: {
          position: "right",
          min: 0,
          max: 10,
          ticks: { color: "#10b981" },
          grid: { display: false }
        }
      }
    }
  });
}

// --- Export / Import JSON ---
document.getElementById("export-btn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `focus-quest-backup-${getTodayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById("import-input").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      const imported = JSON.parse(ev.target.result);
      if (!imported.player || !Array.isArray(imported.goals)) {
        throw new Error("Invalid file");
      }
      state = imported;
      saveState();
      renderAll();
      alert("Backup restored!");
    } catch {
      alert("Invalid JSON backup file.");
    }
  };
  reader.readAsText(file);
  e.target.value = "";
});

// --- Init ---
function renderAll() {
  renderHud();
  renderGoals();
  renderDailies();
  renderStats();
  updateTimerUI();
}

checkMidnightReset();
renderAll();
