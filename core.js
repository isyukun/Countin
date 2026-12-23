/**
 * core.js — Preset fallback, engine skor, storage, dan loader CDN/audio.
 */

export const STORAGE_KEYS = {
  sessions: "boardgame_tracker_sessions_v2",
  customPresets: "boardgame_tracker_custom_presets_v1",
  uiPrefs: "boardgame_tracker_ui_prefs_v1",
};

export const CDN_URLS = {
  swalEsm: "https://esm.sh/sweetalert2@11",
  confettiEsm: "https://esm.sh/canvas-confetti@1.9.3",
  chartJs: "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js",
};

export const FALLBACK_PRESETS = [
  {
    preset_id: "catan",
    game_name: "Catan",
    mode: "categories",
    icon: "crown",
    default_timer_sec: 90,
    win_condition: { target_score: 10, direction: "higher_is_better" },
    categories: [
      { key: "settlements", label: "Settlements", default: 2, min: 0, max: 5, step: 1 },
      { key: "cities", label: "Cities (2 VP)", default: 0, min: 0, max: 8, step: 2 },
      { key: "longest_road", label: "Longest Road", default: 0, min: 0, max: 2, step: 2 },
      { key: "largest_army", label: "Largest Army", default: 0, min: 0, max: 2, step: 2 },
      { key: "vp_cards", label: "VP Dev Cards", default: 0, min: 0, max: 5, step: 1 },
    ],
  },
  {
    preset_id: "splendor",
    game_name: "Splendor",
    mode: "categories",
    icon: "gem",
    default_timer_sec: 60,
    win_condition: { target_score: 15, direction: "higher_is_better" },
    categories: [
      { key: "dev_cards", label: "Development Cards", default: 0, min: 0, step: 1 },
      { key: "nobles", label: "Nobles (3 VP)", default: 0, min: 0, step: 3 },
    ],
  },
  {
    preset_id: "azul",
    game_name: "Azul",
    mode: "categories",
    icon: "layout-grid",
    default_timer_sec: 60,
    win_condition: { direction: "higher_is_better" },
    categories: [
      { key: "wall_tiles", label: "Wall Tiles (In-Round)", default: 0, min: 0, step: 1 },
      { key: "rows", label: "Complete Rows (2 VP)", default: 0, min: 0, max: 10, step: 2 },
      { key: "columns", label: "Complete Columns (7 VP)", default: 0, min: 0, max: 35, step: 7 },
      { key: "colors", label: "Complete Colors (10 VP)", default: 0, min: 0, max: 50, step: 10 },
      { key: "floor_penalty", label: "Floor Line Penalty", default: 0, max: 0, step: 1 },
    ],
  },
  {
    preset_id: "simple-counter",
    game_name: "Custom / Simple Counter",
    mode: "counter",
    icon: "hash",
    default_timer_sec: 30,
    categories: [{ key: "score", label: "Skor", default: 0, step: 1 }],
  },
];

// --- CDN Sync & Lazy Loaders ---
export async function resolveSwal() {
  if (window.Swal?.fire) return window.Swal;
  try {
    const mod = await import(CDN_URLS.swalEsm);
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

let confettiFn = null;
export async function triggerWinConfetti() {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  try {
    if (!confettiFn) {
      const mod = await import(CDN_URLS.confettiEsm);
      confettiFn = mod.default ?? mod.confetti;
    }
    confettiFn?.({ particleCount: 70, spread: 65, origin: { y: 0.65 } });
  } catch {
    // Abaikan jika offline / CDN diblokir
  }
}

let chartLoadPromise = null;
export function loadChartJs() {
  if (window.Chart) return Promise.resolve(window.Chart);
  if (chartLoadPromise) return chartLoadPromise;
  chartLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = CDN_URLS.chartJs;
    s.async = true;
    s.onload = () => resolve(window.Chart);
    s.onerror = reject;
    document.head.appendChild(s);
  });
  return chartLoadPromise;
}

export function playTimerBeep(enabled) {
  if (!enabled) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = 740;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
    setTimeout(() => ctx.close?.(), 400);
  } catch {
    // Ignore autoplay/audio restriction
  }
}

export function refreshIcons(scope = document) {
  if (window.lucide?.createIcons) {
    window.lucide.createIcons({ root: scope });
  }
}

export function createNotifier(Swal) {
  return {
    toast(title, icon = "success") {
      if (Swal?.mixin) {
        Swal.mixin({
          toast: true,
          position: "top-end",
          showConfirmButton: false,
          timer: 1800,
          timerProgressBar: true,
        }).fire({ icon, title });
      }
    },
    error(title, text = "") {
      if (Swal?.fire) return Swal.fire({ icon: "error", title, text });
      alert(`${title}${text ? `: ${text}` : ""}`);
    },
    async confirm({ title, text, confirmText = "Ya" }) {
      if (Swal?.fire) {
        const res = await Swal.fire({
          title,
          text,
          icon: "warning",
          showCancelButton: true,
          confirmButtonText: confirmText,
          cancelButtonText: "Batal",
        });
        return Boolean(res.isConfirmed);
      }
      return confirm(`${title}\n${text}`);
    },
  };
}

export function secureRandomIndex(length) {
  if (length <= 1) return 0;
  if (crypto?.getRandomValues) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] % length;
  }
  return Math.floor(Math.random() * length);
}

// --- Engine ---
export const Engine = {
  nowIso: () => new Date().toISOString(),
  findPreset: (presets, id) => presets.find((p) => p.preset_id === id) ?? null,
  getCategoryDef: (preset, key) => preset?.categories?.find((c) => c.key === key) ?? null,

  clamp(catDef, value) {
    let n = Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0;
    if (catDef && typeof catDef.min === "number" && n < catDef.min) n = catDef.min;
    if (catDef && typeof catDef.max === "number" && n > catDef.max) n = catDef.max;
    return n;
  },

  buildDefaultCategories(preset) {
    const out = {};
    for (const cat of preset?.categories ?? []) {
      out[cat.key] = this.clamp(cat, cat.default ?? 0);
    }
    return out;
  },

  calculateTotal(categories = {}) {
    return Object.values(categories).reduce(
      (sum, v) => sum + (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : 0),
      0
    );
  },

  applyDelta(session, playerId, categoryKey, delta, preset) {
    const ts = this.nowIso();
    const players = (session.players ?? []).map((p) => {
      if (p.id !== playerId) return p;
      const catDef = this.getCategoryDef(preset, categoryKey);
      const curr = Number(p.categories?.[categoryKey] ?? 0);
      const categories = {
        ...p.categories,
        [categoryKey]: this.clamp(catDef, curr + Number(delta)),
      };
      return { ...p, categories, total_score: this.calculateTotal(categories), updated_at: ts };
    });
    return { ...session, players, revision: Number(session.revision ?? 1) + 1, updated_at: ts };
  },

  setCategoryValue(session, playerId, categoryKey, nextVal, preset) {
    const ts = this.nowIso();
    const players = (session.players ?? []).map((p) => {
      if (p.id !== playerId) return p;
      const catDef = this.getCategoryDef(preset, categoryKey);
      const categories = {
        ...p.categories,
        [categoryKey]: this.clamp(catDef, nextVal),
      };
      return { ...p, categories, total_score: this.calculateTotal(categories), updated_at: ts };
    });
    return { ...session, players, revision: Number(session.revision ?? 1) + 1, updated_at: ts };
  },

  checkWinners(session) {
    const target = session?.win_condition?.target_score;
    if (typeof target !== "number") return [];
    return (session.players ?? []).filter((p) => Number(p.total_score) >= target).map((p) => p.id);
  },
};

// --- Storage ---
export const Storage = {
  emptyStore: () => ({ schema_version: 2, active_session_id: null, sessions: [] }),

  normalizeStore(raw) {
    if (!raw || typeof raw !== "object") return this.emptyStore();
    const sessions = Array.isArray(raw.sessions) ? raw.sessions : raw.session_id ? [raw] : [];
    const activeId =
      raw.active_session_id && sessions.some((s) => s.session_id === raw.active_session_id)
        ? raw.active_session_id
        : sessions[0]?.session_id ?? null;
    return { schema_version: 2, active_session_id: activeId, sessions };
  },

  loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.sessions);
      return raw ? this.normalizeStore(JSON.parse(raw)) : this.emptyStore();
    } catch {
      return this.emptyStore();
    }
  },

  saveStore(store) {
    const normalized = this.normalizeStore(store);
    localStorage.setItem(STORAGE_KEYS.sessions, JSON.stringify(normalized));
    return normalized;
  },

  loadCustomPresets() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.customPresets);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  saveCustomPreset(preset) {
    const map = new Map(this.loadCustomPresets().map((p) => [p.preset_id, p]));
    map.set(preset.preset_id, preset);
    const next = Array.from(map.values());
    localStorage.setItem(STORAGE_KEYS.customPresets, JSON.stringify(next));
    return next;
  },

  removeCustomPreset(presetId) {
    const next = this.loadCustomPresets().filter((p) => p.preset_id !== presetId);
    localStorage.setItem(STORAGE_KEYS.customPresets, JSON.stringify(next));
    return next;
  },

  loadUiPrefs() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEYS.uiPrefs) || "{}");
    } catch {
      return {};
    }
  },

  saveUiPrefs(prefs) {
    localStorage.setItem(STORAGE_KEYS.uiPrefs, JSON.stringify(prefs));
  },

  exportJson(store, filename = "sessions-backup.json") {
    const blob = new Blob([JSON.stringify(this.normalizeStore(store), null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

export async function fetchPresetsWithFallback() {
  try {
    const res = await fetch("./data/presets.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (Array.isArray(data.presets) && data.presets.length > 0) return data.presets;
  } catch (err) {
    console.warn("Fetch presets.json gagal, pakai FALLBACK_PRESETS:", err);
  }
  return FALLBACK_PRESETS;
}