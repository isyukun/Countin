/**
 * app.js — UI controller, timer/wake-lock, undo stack, modal, dan event binding.
 */

import {
  Engine,
  Storage,
  createNotifier,
  fetchPresetsWithFallback,
  loadChartJs,
  playTimerBeep,
  refreshIcons,
  resolveSwal,
  secureRandomIndex,
  triggerWinConfetti,
} from "./core.js";

const state = {
  basePresetIds: new Set(),
  presets: [],
  store: Storage.emptyStore(),
  notify: createNotifier(null),
  undoStack: new Map(),
  celebratedSessions: new Set(),
  wakeLockSentinel: null,
  prefs: {
    compact: false,
    sound: true,
    countdownMode: false,
    targetSec: 60,
  },
  timer: {
    round: 1,
    turnIndex: 0,
    startPlayerIndex: 0,
    elapsedSec: 0,
    running: false,
    beeped: false,
    intervalId: null,
  },
};

const getActiveSession = () =>
  state.store.sessions.find((s) => s.session_id === state.store.active_session_id) ?? null;

async function toggleWakeLock() {
  if (!("wakeLock" in navigator)) {
    state.notify.toast("Browser tidak mendukung Wake Lock", "info");
    return;
  }
  if (state.wakeLockSentinel) {
    await state.wakeLockSentinel.release().catch(() => {});
    state.wakeLockSentinel = null;
    state.notify.toast("Wake Lock nonaktif", "info");
  } else {
    try {
      state.wakeLockSentinel = await navigator.wakeLock.request("screen");
      state.wakeLockSentinel.addEventListener("release", () => {
        state.wakeLockSentinel = null;
        render();
      });
      state.notify.toast("Layar tetap menyala (Wake Lock aktif)");
    } catch (err) {
      state.notify.error("Wake Lock gagal", err.message);
    }
  }
  render();
}

function formatTimerValue() {
  const sec = state.prefs.countdownMode
    ? Math.max(0, (state.prefs.targetSec || 60) - state.timer.elapsedSec)
    : state.timer.elapsedSec;
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function patchTimerUi(root) {
  const session = getActiveSession();
  const players = session?.players ?? [];
  const activePlayer = players[state.timer.turnIndex % Math.max(players.length, 1)];

  const roundEl = root.querySelector("#round-counter");
  const turnPlayerEl = root.querySelector("#active-turn-player");
  const displayEl = root.querySelector("#turn-timer-display");
  const toggleBtn = root.querySelector("#timer-toggle-btn");

  if (roundEl) roundEl.textContent = String(state.timer.round);
  if (turnPlayerEl) turnPlayerEl.textContent = activePlayer?.name ?? "-";
  if (displayEl) {
    displayEl.textContent = formatTimerValue();
    const isLow =
      state.prefs.countdownMode &&
      Math.max(0, (state.prefs.targetSec || 60) - state.timer.elapsedSec) <= 10;
    displayEl.classList.toggle("text-rose-400", isLow);
    displayEl.classList.toggle("text-amber-300", !isLow);
  }
  if (toggleBtn) {
    toggleBtn.innerHTML = `<i data-lucide="${state.timer.running ? "pause" : "play"}" class="h-4 w-4"></i>`;
    refreshIcons(toggleBtn);
  }
}

function ensureTimerLoop(root) {
  if (state.timer.intervalId) return;
  state.timer.intervalId = setInterval(() => {
    if (!state.timer.running) return;
    state.timer.elapsedSec += 1;
    if (
      state.prefs.countdownMode &&
      !state.timer.beeped &&
      state.timer.elapsedSec >= (state.prefs.targetSec || 60)
    ) {
      state.timer.beeped = true;
      playTimerBeep(state.prefs.sound);
      state.notify.toast("Waktu giliran habis", "warning");
    }
    patchTimerUi(root);
  }, 1000);
}

function pushUndo(session) {
  const stack = state.undoStack.get(session.session_id) ?? [];
  stack.push(structuredClone(session));
  if (stack.length > 30) stack.shift();
  state.undoStack.set(session.session_id, stack);
}

function updateActiveSession(mutator, { recordUndo = false } = {}) {
  const current = getActiveSession();
  if (!current) return;
  if (recordUndo) pushUndo(current);

  const nextSession = mutator(current);
  const sessions = state.store.sessions.map((s) =>
    s.session_id === current.session_id ? nextSession : s
  );
  state.store = Storage.saveStore({ ...state.store, sessions });

  const winners = Engine.checkWinners(nextSession);
  if (winners.length > 0 && !state.celebratedSessions.has(nextSession.session_id)) {
    state.celebratedSessions.add(nextSession.session_id);
    triggerWinConfetti();
  }
}

async function openCustomPresetModal() {
  const Swal = await resolveSwal();
  if (!Swal?.fire) return;

  const customList = Storage.loadCustomPresets();
  const customDeleteHtml = customList.length
    ? `<div class="mt-2 border-t border-slate-700 pt-2">
        <div class="mb-1 text-xs text-slate-400">Hapus Preset Custom:</div>
        <div class="flex flex-wrap gap-1.5">
          ${customList
            .map(
              (p) =>
                `<button type="button" data-del-preset="${p.preset_id}" class="rounded bg-rose-950 px-2 py-1 text-xs text-rose-200 hover:bg-rose-900">✕ ${p.game_name}</button>`
            )
            .join("")}
        </div>
      </div>`
    : "";

  const { value } = await Swal.fire({
    title: "Preset Game Baru",
    html: `
      <div class="flex flex-col gap-3 text-left text-sm">
        <label class="flex flex-col gap-1">
          <span>Nama Game</span>
          <input id="swal-game-name" class="swal2-input m-0 w-full" placeholder="Contoh: Forest Shuffle" />
        </label>
        <div class="grid grid-cols-2 gap-2">
          <label class="flex flex-col gap-1">
            <span>Target Menang</span>
            <input id="swal-target" type="number" min="1" class="swal2-input m-0 w-full" placeholder="Opsional" />
          </label>
          <label class="flex flex-col gap-1">
            <span>Timer (detik)</span>
            <input id="swal-timer" type="number" min="10" class="swal2-input m-0 w-full" value="60" />
          </label>
        </div>
        <label class="flex flex-col gap-1">
          <span>Kategori (pisahkan koma)</span>
          <input id="swal-cats" class="swal2-input m-0 w-full" value="Skor Utama, Bonus" />
        </label>
        ${customDeleteHtml}
      </div>
    `,
    didOpen: (popup) => {
      popup.querySelectorAll("[data-del-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.delPreset;
          Storage.removeCustomPreset(id);
          state.presets = state.presets.filter((p) => p.preset_id !== id);
          Swal.close();
          render();
          state.notify.toast("Preset custom dihapus", "info");
        });
      });
    },
    focusConfirm: false,
    showCancelButton: true,
    confirmButtonText: "Simpan",
    cancelButtonText: "Batal",
    preConfirm: () => {
      const name = document.querySelector("#swal-game-name")?.value?.trim();
      const targetRaw = document.querySelector("#swal-target")?.value?.trim();
      const timerRaw = Number(document.querySelector("#swal-timer")?.value || 60);
      const catsRaw = document.querySelector("#swal-cats")?.value ?? "";
      if (!name) {
        Swal.showValidationMessage("Nama game wajib diisi.");
        return false;
      }
      const labels = catsRaw.split(",").map((s) => s.trim()).filter(Boolean);
      const categories = (labels.length ? labels : ["Skor"]).map((label, i) => ({
        key: label.toLowerCase().replace(/[^a-z0-9]+/g, "_") || `cat_${i + 1}`,
        label,
        default: 0,
        step: 1,
      }));
      return {
        preset_id: `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36).slice(-4)}`,
        game_name: name,
        mode: categories.length > 1 ? "categories" : "counter",
        default_timer_sec: Math.max(10, timerRaw),
        ...(targetRaw ? { win_condition: { target_score: Number(targetRaw) } } : {}),
        categories,
      };
    },
  });

  if (!value) return;
  Storage.saveCustomPreset(value);
  state.presets = [...state.presets, value];
  render();
  state.notify.toast(`Preset "${value.game_name}" tersimpan`);
}

async function openQuickInputModal(playerId, catKey, catLabel, currentVal) {
  const Swal = await resolveSwal();
  if (!Swal?.fire) return;
  const res = await Swal.fire({
    title: `Set ${catLabel}`,
    input: "number",
    inputValue: String(currentVal),
    showCancelButton: true,
    confirmButtonText: "Terapkan",
    cancelButtonText: "Batal",
  });
  if (!res.isConfirmed || res.value === "" || res.value === undefined) return;
  updateActiveSession(
    (session) => {
      const preset = Engine.findPreset(state.presets, session.preset_id);
      return Engine.setCategoryValue(session, playerId, catKey, Number(res.value), preset);
    },
    { recordUndo: true }
  );
  render();
}

async function openBreakdownModal() {
  const session = getActiveSession();
  if (!session?.players?.length) return;
  const Swal = await resolveSwal();
  if (!Swal?.fire) return;

  const preset = Engine.findPreset(state.presets, session.preset_id);
  const catDefs =
    preset?.categories ??
    Array.from(new Set(session.players.flatMap((p) => Object.keys(p.categories || {})))).map(
      (k) => ({ key: k, label: k })
    );

  await Swal.fire({
    title: `Rekap — ${session.game_name}`,
    width: 680,
    html: `<div class="relative h-64 w-full"><canvas id="breakdown-chart"></canvas></div>`,
    didOpen: async () => {
      try {
        const Chart = await loadChartJs();
        const canvas = document.querySelector("#breakdown-chart");
        if (!canvas || !Chart) return;
        new Chart(canvas, {
          type: "bar",
          data: {
            labels: catDefs.map((c) => c.label),
            datasets: session.players.map((p) => ({
              label: p.name,
              data: catDefs.map((c) => Number(p.categories?.[c.key] ?? 0)),
              backgroundColor: p.color || "#3b82f6",
            })),
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: "#e2e8f0" } } },
            scales: {
              x: { ticks: { color: "#94a3b8" } },
              y: { ticks: { color: "#94a3b8" } },
            },
          },
        });
      } catch {
        // Fallback jika Chart.js gagal dimuat
      }
    },
  });
}

function renderLeaderboard(session) {
  if (!session?.players?.length) return "";
  const ranked = [...session.players].sort((a, b) => b.total_score - a.total_score);
  const topScore = ranked[0].total_score;
  const items = ranked
    .map((p, i) => {
      const diff = p.total_score - topScore;
      return `
        <span class="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900/90 px-3 py-1 text-xs">
          <strong class="text-amber-300">#${i + 1}</strong>
          <span class="h-2.5 w-2.5 rounded-full" style="background:${p.color || "#3b82f6"}"></span>
          <span class="font-medium text-slate-100">${p.name}</span>
          <strong class="tabular-nums text-white">${p.total_score}</strong>
          ${diff < 0 ? `<span class="tabular-nums text-slate-400">(${diff})</span>` : ""}
        </span>
      `;
    })
    .join("");

  return `<section aria-label="Peringkat sesi" class="mb-3 flex flex-wrap items-center gap-2">${items}</section>`;
}

function render() {
  const root = document.querySelector("#app");
  if (!root) return;

  const session = getActiveSession();
  const preset = session ? Engine.findPreset(state.presets, session.preset_id) : null;
  const winners = new Set(session ? Engine.checkWinners(session) : []);
  const undoCount = session ? (state.undoStack.get(session.session_id)?.length ?? 0) : 0;
  const players = session?.players ?? [];
  const startIdx = players.length ? state.timer.startPlayerIndex % players.length : 0;
  const turnIdx = players.length ? state.timer.turnIndex % players.length : 0;

  const presetOptions = state.presets
    .map(
      (p) =>
        `<option value="${p.preset_id}" ${session?.preset_id === p.preset_id ? "selected" : ""}>${p.game_name}</option>`
    )
    .join("");

  const sessionOptions = state.store.sessions
    .map(
      (s) =>
        `<option value="${s.session_id}" ${s.session_id === state.store.active_session_id ? "selected" : ""}>${s.game_name} (${s.players.length}P)</option>`
    )
    .join("");

  const cardsHtml = session
    ? players
        .map((p, idx) => {
          const cats =
            preset?.categories ??
            Object.keys(p.categories).map((k) => ({ key: k, label: k, step: 1 }));
          const rows = cats
            .map((cat) => {
              const step = cat.step ?? 1;
              const val = p.categories?.[cat.key] ?? 0;
              return `
                <div class="cat-row ${state.prefs.compact ? "py-1" : ""}">
                  <span class="truncate text-sm">${cat.label}</span>
                  <div class="cat-controls">
                    <button type="button" class="step-btn" data-action="delta" data-player="${p.id}" data-cat="${cat.key}" data-delta="${-step}">-${step}</button>
                    <button type="button" class="cat-value rounded px-1 hover:bg-slate-800" title="Input angka langsung" data-action="quick" data-player="${p.id}" data-cat="${cat.key}" data-label="${cat.label}" data-val="${val}">${val}</button>
                    <button type="button" class="step-btn" data-action="delta" data-player="${p.id}" data-cat="${cat.key}" data-delta="${step}">+${step}</button>
                  </div>
                </div>
              `;
            })
            .join("");

          const isTurn = idx === turnIdx;
          const isStarter = idx === startIdx;

          return `
            <article class="player-card ${winners.has(p.id) ? "is-winner animate__animated animate__pulse" : ""} ${isTurn ? "ring-1 ring-sky-400/70" : ""}" style="--player-color:${p.color}">
              <div class="player-header">
                <div class="flex flex-wrap items-center gap-1.5">
                  <strong class="inline-flex items-center gap-1.5">
                    <i data-lucide="${p.icon || "meeple"}" class="h-4 w-4"></i>
                    <span>${p.name}</span>
                  </strong>
                  ${isStarter ? `<span class="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">1ST</span>` : ""}
                  ${isTurn ? `<span class="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">GILIRAN</span>` : ""}
                </div>
                <span class="player-total">${p.total_score}</span>
              </div>
              <div class="categories-list">${rows}</div>
            </article>
          `;
        })
        .join("")
    : `<p class="empty-state">Belum ada sesi aktif.</p>`;

  root.innerHTML = `
    <section id="turn-timer-bar" aria-label="Kontrol ronde dan timer giliran" class="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/95 px-3 py-2 text-xs backdrop-blur sm:px-5">
      <div class="flex flex-wrap items-center gap-2">
        <span class="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 font-semibold text-slate-200">
          <i data-lucide="repeat" class="h-3.5 w-3.5 text-sky-400"></i>
          <span>Ronde <strong id="round-counter">${state.timer.round}</strong></span>
        </span>
        <span class="hidden items-center gap-1 text-slate-400 sm:inline-flex">
          <span>Giliran:</span>
          <strong id="active-turn-player" class="text-slate-100">-</strong>
        </span>
        <button id="roll-starter-btn" type="button" class="btn min-h-8 px-2.5 py-1 text-xs" title="Acak pemain mulai">
          <i data-lucide="dices" class="h-3.5 w-3.5"></i>Acak 1st
        </button>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <label class="inline-flex items-center gap-1 text-slate-400">
          <input id="countdown-toggle" type="checkbox" ${state.prefs.countdownMode ? "checked" : ""} />
          <span>CD</span>
        </label>
        <input id="target-sec-input" type="number" min="10" max="3600" value="${state.prefs.targetSec}" class="w-16 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-center font-mono text-xs text-slate-100" title="Durasi timer (detik)" />
        <span id="turn-timer-display" class="min-w-[4.25rem] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-center font-mono text-sm font-bold tabular-nums text-amber-300">${formatTimerValue()}</span>
        <button id="timer-toggle-btn" type="button" class="btn min-h-9 min-w-9 justify-center p-0" aria-label="Toggle timer">
          <i data-lucide="${state.timer.running ? "pause" : "play"}" class="h-4 w-4"></i>
        </button>
        <button id="next-turn-btn" type="button" class="btn btn-primary min-h-9">
          <i data-lucide="step-forward" class="h-3.5 w-3.5"></i>
          <span>Next Turn</span>
        </button>
        <button id="timer-reset-btn" type="button" class="btn min-h-9 min-w-9 justify-center p-0" aria-label="Reset timer">
          <i data-lucide="rotate-ccw" class="h-4 w-4"></i>
        </button>
      </div>
    </section>

    <header class="topbar">
      <h1>Boardgame Tracker</h1>
      <div class="toolbar">
        <select id="preset-select">${presetOptions}</select>
        <select id="session-select">${sessionOptions}</select>
        <button id="add-preset-btn" type="button" class="btn"><i data-lucide="plus" class="h-4 w-4"></i>Preset</button>
        <button id="new-session-btn" type="button" class="btn btn-primary">Sesi Baru</button>
        <button id="dup-session-btn" type="button" class="btn" ${session ? "" : "disabled"}><i data-lucide="copy" class="h-4 w-4"></i>Rematch</button>
        <button id="undo-btn" type="button" class="btn" ${undoCount ? "" : "disabled"}><i data-lucide="undo-2" class="h-4 w-4"></i>Undo (${undoCount})</button>
        <button id="breakdown-btn" type="button" class="btn" ${session ? "" : "disabled"}><i data-lucide="bar-chart-3" class="h-4 w-4"></i>Rekap</button>
        <button id="compact-btn" type="button" class="btn"><i data-lucide="rows-3" class="h-4 w-4"></i>${state.prefs.compact ? "Normal" : "Compact"}</button>
        <button id="wakelock-btn" type="button" class="btn"><i data-lucide="sun" class="h-4 w-4"></i>${state.wakeLockSentinel ? "Screen On" : "Wake Lock"}</button>
        <button id="sound-btn" type="button" class="btn" title="Suara timer"><i data-lucide="${state.prefs.sound ? "volume-2" : "volume-x"}" class="h-4 w-4"></i></button>
        <button id="export-btn" type="button" class="btn"><i data-lucide="download" class="h-4 w-4"></i>Export</button>
        <label class="btn cursor-pointer">
          <i data-lucide="upload" class="h-4 w-4"></i>Import
          <input id="import-input" type="file" accept="application/json,.json" hidden />
        </label>
        <button id="reset-store-btn" type="button" class="btn">Reset</button>
      </div>
    </header>

    <main class="container">
      <section class="session-bar">
        <h2>${session ? session.game_name : "Tidak ada sesi"}</h2>
        <form id="add-player-form" class="add-player-form">
          <input id="player-name" type="text" placeholder="Nama pemain" required />
          <input id="player-color" type="color" value="#2563EB" />
          <button type="submit" class="btn btn-accent">+ Pemain</button>
        </form>
      </section>
      ${renderLeaderboard(session)}
      <section class="players-grid">${cardsHtml}</section>
    </main>
  `;

  patchTimerUi(root);
  refreshIcons(root);
  bindDynamicEvents(root);
  ensureTimerLoop(root);
}

function createSessionFromPreset(preset, roster, gameNameOverride) {
  const ts = Engine.nowIso();
  const sessionId = `sess-${Date.now()}`;
  return {
    session_id: sessionId,
    preset_id: preset.preset_id,
    game_name: gameNameOverride || preset.game_name,
    mode: preset.mode || "categories",
    status: "active",
    win_condition: preset.win_condition ?? null,
    revision: 1,
    created_at: ts,
    updated_at: ts,
    players: roster.map((r, i) => {
      const categories = Engine.buildDefaultCategories(preset);
      return {
        id: `p-${i + 1}-${Math.random().toString(36).slice(2, 5)}`,
        name: r.name,
        color: r.color || "#2563EB",
        icon: r.icon || preset.icon || "meeple",
        categories,
        total_score: Engine.calculateTotal(categories),
        updated_at: ts,
      };
    }),
  };
}

function bindDynamicEvents(root) {
  root.querySelector("#roll-starter-btn")?.addEventListener("click", () => {
    const players = getActiveSession()?.players ?? [];
    if (!players.length) return;
    const picked = secureRandomIndex(players.length);
    state.timer.startPlayerIndex = picked;
    state.timer.turnIndex = picked;
    state.timer.elapsedSec = 0;
    state.timer.beeped = false;
    render();
    state.notify.toast(`Pemain mulai: ${players[picked].name}`);
  });

  root.querySelector("#countdown-toggle")?.addEventListener("change", (e) => {
    state.prefs.countdownMode = e.target.checked;
    state.timer.elapsedSec = 0;
    state.timer.beeped = false;
    Storage.saveUiPrefs(state.prefs);
    patchTimerUi(root);
  });

  root.querySelector("#target-sec-input")?.addEventListener("change", (e) => {
    state.prefs.targetSec = Math.max(10, Number(e.target.value || 60));
    state.timer.elapsedSec = 0;
    state.timer.beeped = false;
    Storage.saveUiPrefs(state.prefs);
    patchTimerUi(root);
  });

  root.querySelector("#timer-toggle-btn")?.addEventListener("click", () => {
    state.timer.running = !state.timer.running;
    patchTimerUi(root);
  });

  root.querySelector("#timer-reset-btn")?.addEventListener("click", () => {
    state.timer.running = false;
    state.timer.elapsedSec = 0;
    state.timer.beeped = false;
    patchTimerUi(root);
  });

  root.querySelector("#next-turn-btn")?.addEventListener("click", () => {
    const players = getActiveSession()?.players ?? [];
    if (!players.length) return;
    state.timer.turnIndex += 1;
    if ((state.timer.turnIndex - state.timer.startPlayerIndex) % players.length === 0) {
      state.timer.round += 1;
    }
    state.timer.elapsedSec = 0;
    state.timer.beeped = false;
    render();
  });

  root.querySelector("#add-preset-btn")?.addEventListener("click", openCustomPresetModal);
  root.querySelector("#breakdown-btn")?.addEventListener("click", openBreakdownModal);
  root.querySelector("#wakelock-btn")?.addEventListener("click", toggleWakeLock);

  root.querySelector("#compact-btn")?.addEventListener("click", () => {
    state.prefs.compact = !state.prefs.compact;
    Storage.saveUiPrefs(state.prefs);
    render();
  });

  root.querySelector("#sound-btn")?.addEventListener("click", () => {
    state.prefs.sound = !state.prefs.sound;
    Storage.saveUiPrefs(state.prefs);
    render();
  });

  root.querySelector("#new-session-btn")?.addEventListener("click", () => {
    const presetId = root.querySelector("#preset-select").value;
    const preset = Engine.findPreset(state.presets, presetId) ?? state.presets[0];
    const curr = getActiveSession();
    const roster = curr?.players?.length
      ? curr.players.map(({ name, color, icon }) => ({ name, color, icon }))
      : [
          { name: "Player 1", color: "#2563EB", icon: "meeple" },
          { name: "Player 2", color: "#DC2626", icon: "crown" },
        ];
    const newSession = createSessionFromPreset(preset, roster);
    if (preset.default_timer_sec) state.prefs.targetSec = preset.default_timer_sec;
    state.timer = {
      round: 1,
      turnIndex: 0,
      startPlayerIndex: 0,
      elapsedSec: 0,
      running: false,
      beeped: false,
      intervalId: state.timer.intervalId,
    };
    state.store = Storage.saveStore({
      ...state.store,
      active_session_id: newSession.session_id,
      sessions: [...state.store.sessions, newSession],
    });
    render();
    state.notify.toast(`Sesi ${preset.game_name} dibuat`);
  });

  root.querySelector("#dup-session-btn")?.addEventListener("click", () => {
    const curr = getActiveSession();
    if (!curr) return;
    const preset = Engine.findPreset(state.presets, curr.preset_id) ?? state.presets[0];
    const roster = curr.players.map(({ name, color, icon }) => ({ name, color, icon }));
    const rematch = createSessionFromPreset(preset, roster, `${curr.game_name} (Rematch)`);
    state.store = Storage.saveStore({
      ...state.store,
      active_session_id: rematch.session_id,
      sessions: [...state.store.sessions, rematch],
    });
    render();
    state.notify.toast("Rematch dibuat");
  });

  root.querySelector("#session-select")?.addEventListener("change", (e) => {
    state.timer.turnIndex = 0;
    state.timer.startPlayerIndex = 0;
    state.timer.round = 1;
    state.timer.elapsedSec = 0;
    state.timer.beeped = false;
    state.store = Storage.saveStore({ ...state.store, active_session_id: e.target.value });
    render();
  });

  root.querySelector("#undo-btn")?.addEventListener("click", () => {
    const session = getActiveSession();
    if (!session) return;
    const stack = state.undoStack.get(session.session_id) ?? [];
    const prev = stack.pop();
    if (!prev) return;
    state.undoStack.set(session.session_id, stack);
    const sessions = state.store.sessions.map((s) => (s.session_id === prev.session_id ? prev : s));
    state.store = Storage.saveStore({ ...state.store, sessions });
    render();
    state.notify.toast("Perubahan dibatalkan", "info");
  });

  root.querySelector("#add-player-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = root.querySelector("#player-name")?.value.trim();
    const color = root.querySelector("#player-color")?.value || "#2563EB";
    if (!name) return;

    updateActiveSession(
      (session) => {
        const preset = Engine.findPreset(state.presets, session.preset_id);
        const categories = Engine.buildDefaultCategories(preset);
        const ts = Engine.nowIso();
        return {
          ...session,
          revision: Number(session.revision ?? 1) + 1,
          updated_at: ts,
          players: [
            ...session.players,
            {
              id: `p-${Date.now()}`,
              name,
              color,
              icon: preset?.icon || "meeple",
              categories,
              total_score: Engine.calculateTotal(categories),
              updated_at: ts,
            },
          ],
        };
      },
      { recordUndo: true }
    );
    render();
    state.notify.toast(`${name} masuk ke sesi`);
  });

  root.querySelector(".players-grid")?.addEventListener("click", (e) => {
    const quickBtn = e.target.closest("button[data-action='quick']");
    if (quickBtn) {
      const { player, cat, label, val } = quickBtn.dataset;
      openQuickInputModal(player, cat, label, Number(val));
      return;
    }

    const btn = e.target.closest("button[data-action='delta']");
    if (!btn) return;
    const { player, cat, delta } = btn.dataset;

    updateActiveSession(
      (session) => {
        const preset = Engine.findPreset(state.presets, session.preset_id);
        return Engine.applyDelta(session, player, cat, Number(delta), preset);
      },
      { recordUndo: true }
    );
    render();
  });

  root.querySelector("#export-btn")?.addEventListener("click", () => {
    Storage.exportJson(state.store, `sessions-${new Date().toISOString().slice(0, 10)}.json`);
    state.notify.toast("Backup JSON diunduh");
  });

  root.querySelector("#import-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const incoming = Storage.normalizeStore(parsed);
      if (!incoming.sessions.length) throw new Error("Tidak ada sesi valid di file.");
      const mergedMap = new Map(state.store.sessions.map((s) => [s.session_id, s]));
      for (const s of incoming.sessions) mergedMap.set(s.session_id, s);
      state.store = Storage.saveStore({
        schema_version: 2,
        active_session_id: incoming.active_session_id ?? incoming.sessions[0].session_id,
        sessions: Array.from(mergedMap.values()),
      });
      render();
      state.notify.toast(`${incoming.sessions.length} sesi di-import`);
    } catch (err) {
      state.notify.error("Import JSON gagal", err.message);
    } finally {
      e.target.value = "";
    }
  });

  root.querySelector("#reset-store-btn")?.addEventListener("click", async () => {
    const ok = await state.notify.confirm({
      title: "Reset semua sesi?",
      text: "Data di localStorage akan dihapus.",
      confirmText: "Ya, hapus",
    });
    if (!ok) return;
    state.undoStack.clear();
    state.celebratedSessions.clear();
    state.timer = {
      round: 1,
      turnIndex: 0,
      startPlayerIndex: 0,
      elapsedSec: 0,
      running: false,
      beeped: false,
      intervalId: state.timer.intervalId,
    };
    state.store = Storage.saveStore(Storage.emptyStore());
    render();
    state.notify.toast("Data direset", "info");
  });
}

async function init() {
  state.prefs = { ...state.prefs, ...Storage.loadUiPrefs() };
  const Swal = await resolveSwal();
  state.notify = createNotifier(Swal);

  const basePresets = await fetchPresetsWithFallback();
  state.basePresetIds = new Set(basePresets.map((p) => p.preset_id));
  const customPresets = Storage.loadCustomPresets();
  const merged = new Map(basePresets.map((p) => [p.preset_id, p]));
  for (const cp of customPresets) merged.set(cp.preset_id, cp);
  state.presets = Array.from(merged.values());

  state.store = Storage.loadStore();
  if (state.store.sessions.length === 0) {
    const p = state.presets[0];
    const initial = createSessionFromPreset(p, [
      { name: "Player 1", color: "#2563EB", icon: "meeple" },
      { name: "Player 2", color: "#DC2626", icon: "crown" },
    ]);
    state.store = Storage.saveStore({
      schema_version: 2,
      active_session_id: initial.session_id,
      sessions: [initial],
    });
  }

  render();
}

init();