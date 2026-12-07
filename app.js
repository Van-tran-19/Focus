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
