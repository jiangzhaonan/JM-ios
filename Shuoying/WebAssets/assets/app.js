/* --------------------------------------------------------------------------
   硕英 · 同等学力英语大纲词汇
   Vanilla JS PWA. No dependencies, no network calls, all progress stays local.
   -------------------------------------------------------------------------- */

(() => {
  "use strict";

  const STORAGE_KEY = "shuoying.state.v1";
  const DATA_URL = "data/vocab.json";
  const DAY_MS = 24 * 60 * 60 * 1000;
  const MINUTE_MS = 60 * 1000;
  const INTERVALS = [1, 2, 4, 7, 15, 30, 60, 120];
  const MASTER_LEVEL = 6;
  const PAGE_SIZE = 72;
  const APP_VERSION = "1.0.0";
  const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
  const FILTERS = [
    { id: "all", label: "全部" },
    { id: "new", label: "未学" },
    { id: "learning", label: "学习中" },
    { id: "review", label: "复习中" },
    { id: "mastered", label: "已掌握" },
    { id: "starred", label: "收藏" },
    { id: "mistakes", label: "错词" },
  ];
  const STATUS_LABEL = {
    new: "未学",
    learning: "学习中",
    review: "复习中",
    mastered: "已掌握",
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const icon = (name, extra = "") =>
    `<svg class="icon${extra ? " " + extra : ""}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const escapeHtml = (value) =>
    String(value).replace(/[&<>"']/g, (char) => {
      const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
      return map[char];
    });
  const numberFormat = (value) => Number(value || 0).toLocaleString("en-US");
  const clampInt = (value, min, max, fallback) => {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
  };

  const isIOS =
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isNativeApp = () => window.__SHUOYING_NATIVE__ === true;
  const isStandalone = () =>
    isNativeApp() ||
    window.navigator.standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches;

  let meta = { count: 0, printedStart: 88, printedEnd: 282 };
  let words = [];
  let wordMap = new Map();
  let state;
  let storageWarned = false;
  let toastTimer = null;
  let overlayReturnFocus = null;
  let confirmAction = null;

  const el = {};
  const app = {
    tab: "home",
    library: { query: "", filter: "all", letter: "all", limit: PAGE_SIZE },
    study: null,
    detailId: null,
    viewDirty: false,
    usingKeyboard: false,
  };

  /* ------------------------------------------------------------------------
     Dates, state and persistence
     ------------------------------------------------------------------------ */

  function localDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function dateFromKey(key) {
    const [year, month, day] = String(key).split("-").map(Number);
    return new Date(year, month - 1, day, 12, 0, 0, 0);
  }

  function addDaysKey(key, delta) {
    const date = dateFromKey(key);
    date.setDate(date.getDate() + delta);
    return localDateKey(date);
  }

  function isDateKey(value) {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  }

  function prettyDate(date = new Date()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 · 周${WEEKDAYS[date.getDay()]}`;
  }

  function createEmptyDaily(dateKey = localDateKey()) {
    return {
      date: dateKey,
      seenIds: [],
      newIds: [],
      answers: 0,
      remember: 0,
      fuzzy: 0,
      forgot: 0,
      extraNew: 0,
      lastAt: null,
      seconds: 0,
    };
  }

  function defaultSettings() {
    return { goal: 20, newPerDay: 15, autoSpeak: false };
  }

  function createDefaultState() {
    return {
      version: 1,
      progress: {},
      stars: {},
      settings: defaultSettings(),
      daily: createEmptyDaily(),
      history: {},
      stats: { totalReviews: 0, totalRemembered: 0, startedAt: Date.now() },
      ui: { installDismissed: false },
    };
  }

  function summarizeDaily(daily, goal) {
    return {
      studied: Array.isArray(daily.seenIds) ? daily.seenIds.length : clampInt(daily.studied, 0, 100000, 0),
      newLearned: Array.isArray(daily.newIds) ? daily.newIds.length : clampInt(daily.newLearned, 0, 100000, 0),
      answers: clampInt(daily.answers, 0, 100000, 0),
      remember: clampInt(daily.remember, 0, 100000, 0),
      fuzzy: clampInt(daily.fuzzy, 0, 100000, 0),
      forgot: clampInt(daily.forgot, 0, 100000, 0),
      goal: clampInt(goal, 5, 500, 20),
    };
  }

  /**
   * Accept only well-formed data and words that exist in the bundled list.
   * Used both for loading saved state and for restoring a backup.
   */
  function sanitizeState(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const clean = createDefaultState();
    const incomingSettings = raw.settings && typeof raw.settings === "object" ? raw.settings : {};
    clean.settings = {
      goal: clampInt(incomingSettings.goal, 10, 100, 20),
      newPerDay: clampInt(incomingSettings.newPerDay, 5, 50, 15),
      autoSpeak: incomingSettings.autoSpeak === true,
    };
    if (raw.ui && typeof raw.ui === "object") {
      clean.ui.installDismissed = raw.ui.installDismissed === true;
    }

    const today = localDateKey();

    if (raw.history && typeof raw.history === "object" && !Array.isArray(raw.history)) {
      for (const [key, entry] of Object.entries(raw.history)) {
        if (!isDateKey(key) || !entry || typeof entry !== "object") continue;
        clean.history[key] = {
          studied: clampInt(entry.studied, 0, 100000, 0),
          newLearned: clampInt(entry.newLearned, 0, 100000, 0),
          answers: clampInt(entry.answers, 0, 100000, 0),
          remember: clampInt(entry.remember, 0, 100000, 0),
          fuzzy: clampInt(entry.fuzzy, 0, 100000, 0),
          forgot: clampInt(entry.forgot, 0, 100000, 0),
          goal: clampInt(entry.goal, 5, 500, 20),
        };
      }
    }

    if (raw.progress && typeof raw.progress === "object" && !Array.isArray(raw.progress)) {
      for (const [key, rec] of Object.entries(raw.progress)) {
        const id = Number(key);
        if (!Number.isInteger(id) || !wordMap.has(id) || !rec || typeof rec !== "object") continue;
        const reps = clampInt(rec.reps, 0, 100000, 0);
        if (reps < 1) continue;
        const now = Date.now();
        clean.progress[id] = {
          level: clampInt(rec.level, 0, 8, 0),
          due: Number.isFinite(Number(rec.due)) ? Number(rec.due) : now,
          reps,
          lapses: clampInt(rec.lapses, 0, 100000, 0),
          first: Number.isFinite(Number(rec.first)) ? Number(rec.first) : now,
          last: Number.isFinite(Number(rec.last)) ? Number(rec.last) : now,
        };
      }
    }

    if (Array.isArray(raw.stars)) {
      for (const id of raw.stars) {
        const numericId = Number(id);
        if (Number.isInteger(numericId) && wordMap.has(numericId)) clean.stars[numericId] = true;
      }
    } else if (raw.stars && typeof raw.stars === "object") {
      for (const [key, value] of Object.entries(raw.stars)) {
        const id = Number(key);
        if (value && Number.isInteger(id) && wordMap.has(id)) clean.stars[id] = true;
      }
    }

    if (raw.stats && typeof raw.stats === "object") {
      clean.stats = {
        totalReviews: clampInt(raw.stats.totalReviews, 0, 100000000, 0),
        totalRemembered: clampInt(raw.stats.totalRemembered, 0, 100000000, 0),
        startedAt: Number.isFinite(Number(raw.stats.startedAt)) ? Number(raw.stats.startedAt) : Date.now(),
      };
      clean.stats.totalRemembered = Math.min(clean.stats.totalRemembered, clean.stats.totalReviews);
    }

    if (raw.daily && typeof raw.daily === "object" && isDateKey(raw.daily.date)) {
      const summary = summarizeDaily(raw.daily, clean.settings.goal);
      if (raw.daily.date === today) {
        const daily = createEmptyDaily(today);
        const seen = new Set();
        const fresh = new Set();
        if (Array.isArray(raw.daily.seenIds)) {
          for (const id of raw.daily.seenIds) {
            const numericId = Number(id);
            if (Number.isInteger(numericId) && wordMap.has(numericId) && !seen.has(numericId)) {
              seen.add(numericId);
              daily.seenIds.push(numericId);
            }
          }
        }
        if (Array.isArray(raw.daily.newIds)) {
          for (const id of raw.daily.newIds) {
            const numericId = Number(id);
            if (Number.isInteger(numericId) && wordMap.has(numericId) && !fresh.has(numericId)) {
              fresh.add(numericId);
              daily.newIds.push(numericId);
            }
          }
        }
        Object.assign(daily, {
          answers: summary.answers,
          remember: summary.remember,
          fuzzy: summary.fuzzy,
          forgot: summary.forgot,
          extraNew: clampInt(raw.daily.extraNew, 0, 100, 0),
          lastAt: Number.isFinite(Number(raw.daily.lastAt)) ? Number(raw.daily.lastAt) : null,
          seconds: clampInt(raw.daily.seconds, 0, 1000000, 0),
        });
        clean.daily = daily;
      } else if (summary.answers > 0 && !clean.history[raw.daily.date]) {
        // A saved day that rolled over while the app was closed still counts in history.
        clean.history[raw.daily.date] = summary;
      }
    }

    return clean;
  }

  function rollDay() {
    const today = localDateKey();
    if (!state.daily || state.daily.date !== today) {
      if (state.daily && isDateKey(state.daily.date) && state.daily.answers > 0) {
        state.history[state.daily.date] = summarizeDaily(state.daily, state.settings.goal);
      }
      state.daily = createEmptyDaily(today);
    }
    const historyKeys = Object.keys(state.history).sort();
    if (historyKeys.length > 500) {
      for (const key of historyKeys.slice(0, historyKeys.length - 500)) delete state.history[key];
    }
  }

  function loadState() {
    try {
      const encodedNative = window.__SHUOYING_NATIVE_STATE_B64__;
      if (typeof encodedNative === "string" && encodedNative.length > 0) {
        const binary = window.atob(encodedNative);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) {
          bytes[index] = binary.charCodeAt(index);
        }
        const restoredNative = sanitizeState(JSON.parse(new TextDecoder("utf-8").decode(bytes)));
        if (restoredNative) return restoredNative;
      }
    } catch (error) {
      // A malformed native snapshot should never block the local-storage fallback.
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const restored = sanitizeState(JSON.parse(raw));
        if (restored) return restored;
      }
    } catch (error) {
      // Private browsing or a damaged record: start in memory and keep the app usable.
    }
    return createDefaultState();
  }

  function saveState() {
    rollDay();
    const serialized = JSON.stringify(state);
    let wroteNative = false;
    try {
      const handler =
        window.webkit &&
        window.webkit.messageHandlers &&
        window.webkit.messageHandlers.shuoyingState;
      if (handler && typeof handler.postMessage === "function") {
        handler.postMessage(serialized);
        wroteNative = true;
      }
    } catch (error) {
      // Running in a normal browser: only localStorage is used.
    }
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch (error) {
      if (!wroteNative && !storageWarned) {
        storageWarned = true;
        showToast("无法写入本地存储，请检查 Safari 是否处于无痕模式");
      }
    }
  }

  /* ------------------------------------------------------------------------
     Vocabulary data & SRS helpers
     ------------------------------------------------------------------------ */

  async function loadData() {
    const response = await fetch(DATA_URL, { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const raw = await response.json();
    if (!raw || !Array.isArray(raw.words) || raw.words.length === 0) {
      throw new Error("词库文件格式不正确");
    }
    meta = {
      ...(raw.meta || {}),
      count: raw.words.length,
      printedStart: raw.meta?.printedStart ?? 88,
      printedEnd: raw.meta?.printedEnd ?? 282,
      appVersion: raw.meta?.appVersion || APP_VERSION,
    };
    words = raw.words.map((entry, id) => {
      const [word, page, sensePairs] = entry;
      const senses = sensePairs.map(([pos, def]) => ({ pos, def }));
      const letterMatch = String(word).match(/[a-z]/i);
      const letter = letterMatch ? letterMatch[0].toUpperCase() : "#";
      return {
        id,
        word: String(word),
        page: Number(page) || meta.printedStart,
        senses,
        letter,
        search: [
          String(word).toLowerCase(),
          String(word).toLowerCase().replace(/[^a-z]/g, ""),
          senses.map((sense) => sense.def).join(" "),
          senses.map((sense) => `${sense.pos} ${sense.def}`).join(" "),
        ].join(" "),
      };
    });
    wordMap = new Map(words.map((word) => [word.id, word]));
  }

  function getStatus(id) {
    const rec = state.progress[id];
    if (!rec || !rec.reps) return "new";
    if (rec.level === 0) return "learning";
    if (rec.level >= MASTER_LEVEL) return "mastered";
    return "review";
  }

  function statusCounts() {
    const counts = { new: 0, learning: 0, review: 0, mastered: 0 };
    for (const word of words) counts[getStatus(word.id)] += 1;
    return counts;
  }

  function learnedCount() {
    let count = 0;
    for (const word of words) {
      const rec = state.progress[word.id];
      if (rec && rec.reps > 0) count += 1;
    }
    return count;
  }

  function unlearnedCount() {
    let count = 0;
    for (const word of words) {
      const rec = state.progress[word.id];
      if (!rec || !rec.reps) count += 1;
    }
    return count;
  }

  function mistakesCount() {
    let count = 0;
    for (const rec of Object.values(state.progress)) {
      if (rec.lapses > 0) count += 1;
    }
    return count;
  }

  function dueWordIds() {
    const now = Date.now();
    const ids = [];
    for (const [key, rec] of Object.entries(state.progress)) {
      const id = Number(key);
      if (wordMap.has(id) && rec.reps > 0 && rec.due <= now) ids.push(id);
    }
    ids.sort((a, b) => state.progress[a].due - state.progress[b].due || a - b);
    return ids;
  }

  function remainingNewCount() {
    const quota = state.settings.newPerDay + state.daily.extraNew;
    return Math.max(0, quota - state.daily.newIds.length);
  }

  function buildQueue() {
    const due = dueWordIds();
    const dueSet = new Set(due);
    const fresh = [];
    const quota = remainingNewCount();
    if (quota > 0) {
      for (const word of words) {
        if (!state.progress[word.id] && !dueSet.has(word.id)) {
          fresh.push(word.id);
          if (fresh.length >= quota) break;
        }
      }
    }
    return [...due, ...fresh];
  }

  function computeStreak() {
    const active = new Set();
    for (const [key, entry] of Object.entries(state.history)) {
      if (entry && entry.answers > 0) active.add(key);
    }
    const today = localDateKey();
    if (state.daily.answers > 0) active.add(today);
    let cursor = active.has(today) ? today : addDaysKey(today, -1);
    let streak = 0;
    while (active.has(cursor)) {
      streak += 1;
      cursor = addDaysKey(cursor, -1);
    }
    return streak;
  }

  function shortMeaning(word, maxSenses = 2) {
    return word.senses
      .slice(0, maxSenses)
      .map((sense) => `${sense.pos} ${sense.def}`)
      .join("；");
  }

  function dueLabel(rec) {
    if (!rec || !rec.reps) return "尚未学习";
    const diff = rec.due - Date.now();
    if (diff <= 0) return "现在到期";
    if (diff < 60 * MINUTE_MS) return `${Math.max(1, Math.ceil(diff / MINUTE_MS))} 分钟后`;
    if (diff < DAY_MS) return `${Math.max(1, Math.ceil(diff / (60 * MINUTE_MS)))} 小时后`;
    const days = Math.ceil(diff / DAY_MS);
    if (days === 1) return "明天";
    if (days <= 30) return `${days} 天后`;
    const date = new Date(rec.due);
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }

  function knowPreview(rec) {
    if (!rec || rec.level === 0) return "1 天后";
    if (rec.level >= 8) return "120 天后";
    return `${INTERVALS[rec.level]} 天后`;
  }

  function statusBadge(status) {
    return `<span class="mini-status mini-status--${status}">${STATUS_LABEL[status]}</span>`;
  }

  /* ------------------------------------------------------------------------
     View switching
     ------------------------------------------------------------------------ */

  function syncScrollLock() {
    const locked = Boolean(el.overlayRoot.innerHTML) || Boolean(app.study);
    document.documentElement.classList.toggle("is-modal-open", locked);
  }

  function updateTabbar() {
    for (const button of document.querySelectorAll(".tab")) {
      const active = button.dataset.tab === app.tab;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
  }

  function renderView(options = {}) {
    rollDay();
    const y = window.scrollY;
    if (app.tab === "home") el.view.innerHTML = homeHTML();
    else if (app.tab === "library") el.view.innerHTML = libraryHTML();
    else el.view.innerHTML = meHTML();
    el.view.classList.remove("page-enter");
    void el.view.offsetWidth;
    el.view.classList.add("page-enter");
    updateTabbar();
    if (app.tab === "library") {
      renderLibraryResults();
      if (options.focusSearch) {
        const input = $("#searchInput");
        if (input) {
          input.focus({ preventScroll: true });
          const length = input.value.length;
          try {
            input.setSelectionRange(length, length);
          } catch (error) {
            /* type=search implementations vary */
          }
        }
      }
    }
    requestAnimationFrame(() => {
      window.scrollTo(0, options.preserveScroll ? y : 0);
    });
  }

  function switchTab(tab, options = {}) {
    if (!["home", "library", "me"].includes(tab)) return;
    app.tab = tab;
    if (tab === "library" && options.resetFilters) {
      app.library = { query: "", filter: "all", letter: "all", limit: PAGE_SIZE };
    }
    renderView({ preserveScroll: Boolean(options.preserveScroll), focusSearch: options.focusSearch });
  }

  function refreshCurrentView() {
    renderView({ preserveScroll: true });
  }

  /* ------------------------------------------------------------------------
     Home
     ------------------------------------------------------------------------ */

  function shouldShowInstallBanner() {
    return isIOS && !isStandalone() && !state.ui.installDismissed;
  }

  function homeHTML() {
    const studied = state.daily.seenIds.length;
    const goal = state.settings.goal;
    const percent = goal > 0 ? Math.min(100, Math.round((studied / goal) * 100)) : 0;
    const due = dueWordIds().length;
    const remainingNew = remainingNewCount();
    const remaining = due + remainingNew;
    const counts = statusCounts();
    const streak = computeStreak();
    const allLearned = learnedCount() === words.length;
    const radius = 33;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference * (1 - percent / 100);
    const ringLabel = percent + "%";

    let heroCopy;
    if (remaining > 0) {
      heroCopy = `待复习 ${due} 个，新词 ${remainingNew} 个。按自己的节奏，一次只记一个。`;
    } else if (studied >= goal) {
      heroCopy = allLearned
        ? "今日目标已达成，整个词库也已走完一遍。明天再来按时重逢。"
        : "今日目标已达成。想多走一步，可以再加练一组新词。";
    } else if (allLearned) {
      heroCopy = "大纲里的词都已学过，今天暂时没有到期复习。";
    } else {
      heroCopy = "今天没有到期复习或待学新词，可以从容加练一组。";
    }

    const ctaLabel = remaining > 0 ? "开始今日复习" : allLearned ? "去词库自由回顾" : "再加练 10 个新词";
    const mistakeCount = mistakesCount();
    const starCount = Object.keys(state.stars).length;

    return `
      <div class="page-enter">
        <header class="page-head">
          <div class="brand-lockup">
            <div class="brand-mark" aria-hidden="true">硕</div>
            <div>
              <h1 class="brand-name">硕英</h1>
              <p class="brand-sub">同等学力 · 英语大纲词汇</p>
            </div>
          </div>
          <div class="streak-pill" aria-label="已连续学习 ${streak} 天" title="连续学习天数">
            ${icon("flame")}<b>${streak}</b><span>天</span>
          </div>
        </header>

        <section class="hero" aria-labelledby="hero-heading">
          <div class="hero-top">
            <div class="hero-copy">
              <span class="eyebrow" id="hero-heading">今日复习 · ${prettyDate()}</span>
              <div class="hero-count"><strong>${studied}</strong><span>/ ${goal} 词</span></div>
              <p>${escapeHtml(heroCopy)}</p>
            </div>
            <div class="hero-ring" role="img" aria-label="今日目标完成 ${percent}%">
              <svg viewBox="0 0 82 82" aria-hidden="true">
                <circle class="ring-track" cx="41" cy="41" r="${radius}"></circle>
                <circle class="ring-value" cx="41" cy="41" r="${radius}" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></circle>
              </svg>
              <span class="hero-ring-label">${ringLabel}</span>
            </div>
          </div>
          <button class="hero-cta" type="button" data-action="home-primary">
            <span>${ctaLabel}</span>${icon("arrow-right")}
          </button>
        </section>

        <div class="quick-stats" aria-label="词库概览">
          <div class="stat-card">
            <span class="stat-icon" aria-hidden="true">${icon("book")}</span>
            <div><div class="stat-value">${numberFormat(words.length)}</div><div class="stat-label">大纲全部词汇</div></div>
          </div>
          <div class="stat-card">
            <span class="stat-icon stat-icon--coral" aria-hidden="true">${icon("leaf")}</span>
            <div><div class="stat-value">${numberFormat(counts.learning + counts.review + counts.mastered)}</div><div class="stat-label">已经遇见的词</div></div>
          </div>
          <div class="stat-card">
            <span class="stat-icon stat-icon--gold" aria-hidden="true">${icon("check")}</span>
            <div><div class="stat-value">${numberFormat(counts.mastered)}</div><div class="stat-label">已经掌握的词</div></div>
          </div>
        </div>

        <div class="section-head">
          <h2 class="section-title">随手翻翻</h2>
          <span class="section-note">按自己的需要进入</span>
        </div>
        <div class="shortcut-grid">
          <button class="shortcut" type="button" data-action="open-library" data-filter="mistakes">
            <span class="shortcut-icon shortcut-icon--coral" aria-hidden="true">${icon("rotate")}</span>
            <span><span class="shortcut-name">错词本</span><span class="shortcut-sub">${mistakeCount} 个待回看</span></span>
          </button>
          <button class="shortcut" type="button" data-action="open-library" data-filter="starred">
            <span class="shortcut-icon shortcut-icon--gold" aria-hidden="true">${icon("star")}</span>
            <span><span class="shortcut-name">我的收藏</span><span class="shortcut-sub">${starCount} 个已收藏</span></span>
          </button>
          <button class="shortcut" type="button" data-action="open-library" data-filter="all">
            <span class="shortcut-icon" aria-hidden="true">${icon("book")}</span>
            <span><span class="shortcut-name">大纲词库</span><span class="shortcut-sub">${numberFormat(words.length)} 词可查</span></span>
          </button>
        </div>

        <div class="rhythm-card">
          ${icon("leaf")}
          <div>
            <strong>复习节奏</strong>
            <p>先复习到期词，再认识新词。选择「不认识」的词会在本组末尾再次出现；选择「认识」后，复习间隔会逐步拉长。</p>
          </div>
        </div>

        ${
          shouldShowInstallBanner()
            ? `<div class="install-banner">
                <span class="install-banner-icon" aria-hidden="true">${icon("download")}</span>
                <div class="install-banner-text"><b>把硕英放到主屏幕</b><span>全屏使用，断网也能背</span></div>
                <button class="text-btn" type="button" data-action="install-help">如何添加</button>
                <button class="install-banner-dismiss" type="button" data-action="dismiss-install" aria-label="不再显示添加主屏幕提示">${icon("x")}</button>
              </div>`
            : ""
        }
        <p class="home-footnote">词汇来自第六版大纲附录一 · 学习记录只保存在这台设备</p>
      </div>
    `;
  }

  /* ------------------------------------------------------------------------
     Library
     ------------------------------------------------------------------------ */

  function filterCounts() {
    const counts = { all: words.length, new: 0, learning: 0, review: 0, mastered: 0, starred: 0, mistakes: 0 };
    for (const word of words) {
      counts[getStatus(word.id)] += 1;
      if (state.stars[word.id]) counts.starred += 1;
      if (state.progress[word.id] && state.progress[word.id].lapses > 0) counts.mistakes += 1;
    }
    return counts;
  }

  function availableLetters() {
    const set = new Set();
    for (const word of words) set.add(word.letter);
    return Array.from(set).sort();
  }

  function getFilteredWords() {
    const query = app.library.query.trim().toLowerCase();
    const filter = app.library.filter;
    const letter = app.library.letter;
    return words.filter((word) => {
      if (letter !== "all" && word.letter !== letter) return false;
      if (query && !word.search.includes(query)) return false;
      const rec = state.progress[word.id];
      switch (filter) {
        case "new":
          return !rec || !rec.reps;
        case "learning":
          return getStatus(word.id) === "learning";
        case "review":
          return getStatus(word.id) === "review";
        case "mastered":
          return getStatus(word.id) === "mastered";
        case "starred":
          return Boolean(state.stars[word.id]);
        case "mistakes":
          return Boolean(rec && rec.lapses > 0);
        default:
          return true;
      }
    });
  }

  function libraryHTML() {
    const counts = filterCounts();
    const letters = availableLetters();
    const filterLabel = FILTERS.find((item) => item.id === app.library.filter)?.label || "全部";
    return `
      <div class="page-enter">
        <div class="library-title-row">
          <div>
            <span class="eyebrow">Syllabus Vocabulary</span>
            <h1 class="page-title">大纲词库</h1>
            <p class="page-sub">第六版附录一 · 共 ${numberFormat(words.length)} 词 · 按字母顺序</p>
          </div>
          <button class="round-button" type="button" data-action="random-word" aria-label="随机打开一个单词" title="随机打开一个单词">${icon("shuffle")}</button>
        </div>

        <label class="search-box" for="searchInput">
          ${icon("search")}
          <input id="searchInput" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="搜索英文单词或中文释义" value="${escapeHtml(app.library.query)}" aria-label="搜索英文单词或中文释义" />
          <button class="search-clear" id="searchClear" type="button" data-action="clear-search" aria-label="清空搜索" ${app.library.query ? "" : "hidden"}>${icon("x")}</button>
        </label>

        <div class="filter-row" role="group" aria-label="按学习状态筛选">
          ${FILTERS.map(
            (filter) => `<button class="filter-chip${app.library.filter === filter.id ? " is-active" : ""}" type="button" data-filter="${filter.id}" aria-pressed="${app.library.filter === filter.id}">${filter.label}${filter.id === "all" ? "" : `<span>${numberFormat(counts[filter.id])}</span>`}</button>`
          ).join("")}
        </div>

        <div class="letter-row" role="group" aria-label="按首字母筛选">
          <button class="letter-button${app.library.letter === "all" ? " is-active" : ""}" type="button" data-letter="all" aria-pressed="${app.library.letter === "all"}">全部</button>
          ${letters.map((letter) => `<button class="letter-button${app.library.letter === letter ? " is-active" : ""}" type="button" data-letter="${escapeHtml(letter)}" aria-pressed="${app.library.letter === letter}" aria-label="首字母 ${escapeHtml(letter)}">${escapeHtml(letter)}</button>`).join("")}
        </div>

        <div class="library-summary" id="librarySummary" aria-live="polite"></div>
        <div id="libraryResults"></div>
        <span class="sr-only" data-library-filter-label>${escapeHtml(filterLabel)}</span>
      </div>
    `;
  }

  function renderLibraryResults(options = {}) {
    const resultsRoot = $("#libraryResults");
    if (!resultsRoot) return;
    const filtered = getFilteredWords();
    const limit = Math.min(app.library.limit, filtered.length);
    const shown = filtered.slice(0, limit);
    const filterLabel = FILTERS.find((item) => item.id === app.library.filter)?.label || "全部";
    const query = app.library.query.trim();
    const summary = $("#librarySummary");
    let summaryText;
    if (query) {
      summaryText = `找到 ${numberFormat(filtered.length)} 个匹配词${app.library.filter !== "all" ? ` · ${filterLabel}` : ""}`;
    } else if (app.library.letter !== "all" || app.library.filter !== "all") {
      summaryText = `${app.library.letter !== "all" ? app.library.letter + " 开头 · " : ""}${filterLabel} · ${numberFormat(filtered.length)} 个词`;
    } else {
      summaryText = `收录 ${numberFormat(filtered.length)} 个词 · 按字母顺序排列`;
    }
    summary.innerHTML = `<span>${escapeHtml(summaryText)}</span>${
      query || app.library.filter !== "all" || app.library.letter !== "all"
        ? '<button class="text-link" type="button" data-action="clear-library-filters">重置筛选</button>'
        : ""
    }`;
    const clearButton = $("#searchClear");
    if (clearButton) clearButton.hidden = !app.library.query;

    if (!filtered.length) {
      const emptyCopy = query
        ? "换一个英文拼写或中文释义试试，也可以清空筛选后再看看。"
        : app.library.filter === "mistakes"
          ? "还没有答错过的词。开始复习后，选择「不认识」的词会收进这里。"
          : app.library.filter === "starred"
            ? "还没有收藏。遇到想重点回看的词，点开它，轻点右上角的星标。"
            : "这个筛选下暂时没有单词。";
      resultsRoot.innerHTML = `
        <div class="word-list">
          <div class="empty-state">
            <span class="empty-state-icon" aria-hidden="true">${icon("search")}</span>
            <strong>${query ? "没有找到匹配的单词" : "这里暂时还是空的"}</strong>
            <p>${emptyCopy}</p>
            <button class="text-link" type="button" data-action="clear-library-filters">查看全部词汇</button>
          </div>
        </div>`;
      return;
    }

    let lastLetter = "";
    const rows = [];
    for (const word of shown) {
      if (word.letter !== lastLetter) {
        rows.push(`<div class="letter-heading" aria-hidden="true">${escapeHtml(word.letter)}</div>`);
        lastLetter = word.letter;
      }
      const status = getStatus(word.id);
      const star = state.stars[word.id]
        ? `<svg class="icon star-mini" aria-label="已收藏" role="img"><use href="#i-star"></use></svg>`
        : "";
      rows.push(`
        <button class="word-row" type="button" data-word-id="${word.id}" aria-label="查看 ${escapeHtml(word.word)} 的释义">
          <span class="word-row-main">
            <span class="word-row-top"><span class="word-row-en">${escapeHtml(word.word)}</span> ${statusBadge(status)} ${star}</span>
            <span class="word-row-meaning">${escapeHtml(shortMeaning(word))}</span>
          </span>
          <span class="word-row-arrow" aria-hidden="true">${icon("chevron-right")}</span>
        </button>`);
    }
    resultsRoot.innerHTML = `<div class="word-list">${rows.join("")}</div>${
      filtered.length > limit
        ? `<div class="load-more" id="loadMore">继续上滑，加载更多（还有 ${numberFormat(filtered.length - limit)} 个）</div>`
        : `<div class="load-more">已显示全部 ${numberFormat(filtered.length)} 个词</div>`
    }`;
    setupLoadObserver(filtered.length > limit);
    if (options.keepScroll) {
      // The list grows in place, so the browser keeps the current scroll position.
    }
  }

  let loadObserver = null;
  function setupLoadObserver(hasMore) {
    if (loadObserver) {
      loadObserver.disconnect();
      loadObserver = null;
    }
    if (!hasMore) return;
    const sentinel = $("#loadMore");
    if (!sentinel || typeof IntersectionObserver === "undefined") return;
    loadObserver = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        loadObserver.disconnect();
        loadObserver = null;
        app.library.limit += PAGE_SIZE;
        renderLibraryResults();
      },
      { rootMargin: "320px 0px" }
    );
    loadObserver.observe(sentinel);
  }

  /* ------------------------------------------------------------------------
     Me / progress
     ------------------------------------------------------------------------ */

  function weekData() {
    const today = localDateKey();
    const days = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const key = addDaysKey(today, -offset);
      const date = dateFromKey(key);
      let count = 0;
      if (key === today) count = state.daily.seenIds.length;
      else count = state.history[key]?.studied || 0;
      days.push({
        key,
        count,
        label: offset === 0 ? "今天" : `周${WEEKDAYS[date.getDay()]}`,
        today: offset === 0,
      });
    }
    return days;
  }

  function meHTML() {
    const counts = statusCounts();
    const learned = counts.learning + counts.review + counts.mastered;
    const masteredPct = words.length ? (counts.mastered / words.length) * 100 : 0;
    const streak = computeStreak();
    const totalReviews = state.stats.totalReviews;
    const accuracy = totalReviews ? Math.round((state.stats.totalRemembered / totalReviews) * 100) : null;
    const days = weekData();
    const maxCount = Math.max(1, ...days.map((day) => day.count));
    const chartLabel = days.map((day) => `${day.label} ${day.count} 词`).join("，");
    const profileTitle =
      counts.mastered === words.length && words.length > 0
        ? "大纲词海，已经走完一遍。"
        : learned === 0
          ? "一点一点，背完整个大纲。"
          : "每记住一个，就更近一步。";
    const goal = state.settings.goal;
    const perDay = state.settings.newPerDay;

    return `
      <div class="page-enter">
        <header class="me-head">
          <div>
            <span class="eyebrow">My Notebook</span>
            <h1 class="page-title">我的</h1>
            <p class="page-sub">学习档案 · 只保存在这台设备</p>
          </div>
          <div class="streak-pill" aria-label="已连续学习 ${streak} 天">${icon("flame")}<b>${streak}</b><span>天</span></div>
        </header>

        <section class="profile-card" aria-label="掌握进度">
          <span class="profile-kicker">学习进度</span>
          <h2 class="profile-title">${profileTitle}</h2>
          <div class="profile-progress-head">
            <span>已掌握</span>
            <strong>${numberFormat(counts.mastered)}<small>/ ${numberFormat(words.length)} 词</small></strong>
          </div>
          <div class="mastery-track" role="progressbar" aria-label="大纲词汇掌握进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(masteredPct)}"><i style="width:${masteredPct.toFixed(2)}%"></i></div>
          <div class="profile-mini-stats">
            <div class="profile-mini"><strong>${numberFormat(learned)}</strong><span>已经遇见</span></div>
            <div class="profile-mini"><strong>${numberFormat(totalReviews)}</strong><span>累计作答</span></div>
            <div class="profile-mini"><strong>${accuracy === null ? "—" : accuracy + "%"}</strong><span>记住率</span></div>
          </div>
        </section>

        <section class="me-card">
          <div class="me-card-head">
            <h2 class="me-card-title">近七天</h2>
            <span class="me-card-note">每天背过的词数</span>
          </div>
          <div class="chart-bars" role="img" aria-label="近七天学习词数：${escapeHtml(chartLabel)}">
            ${days
              .map((day) => {
                const height = day.count === 0 ? 4 : Math.max(7, Math.round((day.count / maxCount) * 80));
                return `<div class="chart-col${day.today ? " is-today" : ""}">
                  <span class="chart-value">${day.count}</span>
                  <span class="chart-bar" style="height:${height}px"></span>
                  <span class="chart-label">${day.label}</span>
                </div>`;
              })
              .join("")}
          </div>
        </section>

        <section class="me-card">
          <div class="me-card-head">
            <h2 class="me-card-title">记忆分布</h2>
            <span class="me-card-note">词库整体状态</span>
          </div>
          <div class="distribution-bar" role="img" aria-label="未学 ${counts.new}，学习中 ${counts.learning}，复习中 ${counts.review}，已掌握 ${counts.mastered}">
            <i class="seg-new" style="width:${((counts.new / words.length) * 100).toFixed(2)}%"></i>
            <i class="seg-learning" style="width:${((counts.learning / words.length) * 100).toFixed(2)}%"></i>
            <i class="seg-review" style="width:${((counts.review / words.length) * 100).toFixed(2)}%"></i>
            <i class="seg-mastered" style="width:${((counts.mastered / words.length) * 100).toFixed(2)}%"></i>
          </div>
          <div class="legend">
            <div class="legend-item"><span class="legend-dot"></span>未学<b>${numberFormat(counts.new)}</b></div>
            <div class="legend-item"><span class="legend-dot legend-dot--learning"></span>学习中<b>${numberFormat(counts.learning)}</b></div>
            <div class="legend-item"><span class="legend-dot legend-dot--review"></span>复习中<b>${numberFormat(counts.review)}</b></div>
            <div class="legend-item"><span class="legend-dot legend-dot--mastered"></span>已掌握<b>${numberFormat(counts.mastered)}</b></div>
          </div>
        </section>

        <div class="section-head">
          <h2 class="section-title">学习设置</h2>
          <span class="section-note">按你的节奏来</span>
        </div>
        <section class="settings-card" aria-label="学习设置">
          <div class="setting-row">
            <div class="setting-copy"><span class="setting-name">每日目标</span><span class="setting-desc">首页进度环按这个数量计算</span></div>
            <div class="stepper" role="group" aria-label="每日目标">
              <button type="button" data-step-setting="goal" data-delta="-5" aria-label="减少每日目标" ${goal <= 10 ? "disabled" : ""}>${icon("minus")}</button>
              <span class="stepper-value" aria-live="polite">${goal}</span>
              <button type="button" data-step-setting="goal" data-delta="5" aria-label="增加每日目标" ${goal >= 100 ? "disabled" : ""}>${icon("plus")}</button>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><span class="setting-name">每日新词</span><span class="setting-desc">每次开始复习时最多加入的新词</span></div>
            <div class="stepper" role="group" aria-label="每日新词">
              <button type="button" data-step-setting="newPerDay" data-delta="-5" aria-label="减少每日新词" ${perDay <= 5 ? "disabled" : ""}>${icon("minus")}</button>
              <span class="stepper-value" aria-live="polite">${perDay}</span>
              <button type="button" data-step-setting="newPerDay" data-delta="5" aria-label="增加每日新词" ${perDay >= 50 ? "disabled" : ""}>${icon("plus")}</button>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><span class="setting-name">自动发音</span><span class="setting-desc">每个新词出现时自动朗读</span></div>
            <button class="switch" type="button" role="switch" aria-checked="${state.settings.autoSpeak}" aria-label="自动发音" data-toggle-setting="autoSpeak"></button>
          </div>
        </section>

        <div class="section-head">
          <h2 class="section-title">数据与备份</h2>
          <span class="section-note">换机前记得导出</span>
        </div>
        <section class="settings-card" aria-label="数据与备份">
          ${
            !isStandalone()
              ? `<button class="action-row" type="button" data-action="install-help">
                  <span class="row-icon" aria-hidden="true">${icon("download")}</span>
                  <span class="row-copy"><b>添加到主屏幕</b><span>像 App 一样全屏使用，断网也能背</span></span>
                  ${icon("chevron-right")}
                </button>`
              : ""
          }
          <button class="action-row" type="button" data-action="export-data">
            <span class="row-icon" aria-hidden="true">${icon("download")}</span>
            <span class="row-copy"><b>导出学习备份</b><span>把进度保存为 JSON 文件，换机可恢复</span></span>
            ${icon("chevron-right")}
          </button>
          <button class="action-row" type="button" data-action="import-data">
            <span class="row-icon" aria-hidden="true">${icon("upload")}</span>
            <span class="row-copy"><b>导入学习备份</b><span>从之前导出的 JSON 文件恢复进度</span></span>
            ${icon("chevron-right")}
          </button>
          <button class="action-row" type="button" data-action="reset-progress">
            <span class="row-icon row-icon--danger" aria-hidden="true">${icon("trash")}</span>
            <span class="row-copy"><b>重置学习进度</b><span>清空记忆记录、收藏与统计，保留偏好设置</span></span>
            ${icon("chevron-right")}
          </button>
        </section>

        <section class="about-card" aria-label="关于硕英">
          <h2>关于硕英</h2>
          <p>依据《同等学力人员申请硕士学位英语水平全国统一考试大纲（第六版）》附录一「词汇表」整理，共收录 <b>${numberFormat(words.length)}</b> 个词条，对应原书第 ${meta.printedStart}–${meta.printedEnd} 页。</p>
          <p>每个词条保留词性、中文释义与大纲页码。词库由原书逐页识别并结构化校订；如个别字形与原书有细微差异，以原书为准。</p>
          <div class="about-meta"><span>第六版</span><span>·</span><span>${numberFormat(words.length)} 词</span><span>·</span><span>离线可用</span><span>·</span><span>无需账号</span></div>
        </section>
        <p class="me-footnote">硕英 v${escapeHtml(meta.appVersion || APP_VERSION)} · 学习数据只保存在这台设备</p>
      </div>
    `;
  }

  /* ------------------------------------------------------------------------
     Overlays: word detail, install help, confirmations and toast
     ------------------------------------------------------------------------ */

  function detailHTML(id) {
    const word = wordMap.get(id);
    if (!word) return "";
    const rec = state.progress[id];
    const status = getStatus(id);
    const starred = Boolean(state.stars[id]);
    const nextReview = rec && rec.reps ? `下次复习：${dueLabel(rec)}` : "尚未学习 · 遇见后会按记忆节奏安排复习";
    const longClass = word.word.length > 16 ? " is-long" : "";
    const subActions = [];
    if (status !== "mastered") {
      subActions.push(`<button class="btn btn--secondary btn--small" type="button" data-detail-action="master">${icon("check")}标为已掌握</button>`);
    }
    if (rec && rec.reps > 0) {
      subActions.push(`<button class="btn btn--danger btn--small" type="button" data-detail-action="reset">${icon("rotate")}重新学习</button>`);
    }
    return `
      <div class="backdrop" data-overlay-backdrop>
        <section class="sheet detail-sheet" role="dialog" aria-modal="true" aria-labelledby="detailWord" tabindex="-1">
          <div class="sheet-grip" aria-hidden="true"></div>
          <button class="sheet-close" type="button" data-overlay-close aria-label="关闭单词详情">${icon("x")}</button>
          <div class="detail-top">
            <span class="status-pill status-pill--${status}">${STATUS_LABEL[status]}</span>
            <button class="detail-star${starred ? " is-starred" : ""}" type="button" data-detail-action="star" aria-label="${starred ? "取消收藏" : "收藏这个单词"}" aria-pressed="${starred}">${icon("star")}</button>
          </div>
          <div class="detail-heading-row">
            <h2 class="detail-word${longClass}" id="detailWord">${escapeHtml(word.word)}</h2>
            <button class="detail-speak" type="button" data-detail-action="speak" aria-label="朗读 ${escapeHtml(word.word)}">${icon("speaker")}朗读</button>
          </div>
          <div class="detail-byline"><span>大纲词汇表</span><i></i><span>第 ${word.page} 页</span><i></i><span>按字母顺序收录</span></div>
          <div class="detail-senses">
            ${word.senses.map((sense) => `<div class="sense"><span class="sense-pos">${escapeHtml(sense.pos)}</span><p class="sense-def">${escapeHtml(sense.def)}</p></div>`).join("")}
          </div>
          <div class="detail-meta">${icon("clock")}<span>${nextReview}</span></div>
          <div class="detail-actions">
            <button class="btn btn--primary btn--full" type="button" data-detail-action="study">${icon("arrow-right")}${status === "new" ? "立即学这个词" : "再复习一遍"}</button>
          </div>
          ${
            subActions.length
              ? `<div class="detail-subactions">${subActions.join("")}</div>`
              : ""
          }
        </section>
      </div>`;
  }

  function openOverlay(html, options = {}) {
    if (!el.overlayRoot.innerHTML) {
      overlayReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    el.overlayRoot.innerHTML = html;
    syncScrollLock();
    requestAnimationFrame(() => {
      const target = el.overlayRoot.querySelector(options.focusSelector || ".sheet");
      if (target) target.focus({ preventScroll: true });
    });
  }

  function closeOverlay(options = {}) {
    const shouldRestore = options.restoreFocus !== false;
    const returnTarget = overlayReturnFocus;
    overlayReturnFocus = null;
    confirmAction = null;
    el.overlayRoot.innerHTML = "";
    syncScrollLock();
    if (app.viewDirty) {
      app.viewDirty = false;
      if (!options.skipRefresh) refreshCurrentView();
      return;
    }
    if (shouldRestore && returnTarget && returnTarget.isConnected) {
      returnTarget.focus({ preventScroll: true });
    }
  }

  function openDetail(id) {
    if (!wordMap.has(id)) return;
    app.detailId = id;
    app.viewDirty = false;
    openOverlay(detailHTML(id), { focusSelector: ".sheet" });
  }

  function refreshDetailOverlay() {
    if (app.detailId === null) return;
    if (!el.overlayRoot.querySelector(".detail-sheet")) return;
    el.overlayRoot.innerHTML = detailHTML(app.detailId);
  }

  function openInstallHelp() {
    const steps = isIOS
      ? [
          ["用 <b>Safari</b> 打开本页面", "若在微信或其他 App 里，先点右上角菜单，选择在 Safari 中打开。"],
          ["轻点底部的 <b>分享</b> 按钮", "就是方框中间带向上箭头的图标，然后向上滑动菜单。"],
          ["选择 <b>添加到主屏幕</b>，再点右上角「添加」", "完成后从主屏幕的「硕英」图标打开，即可全屏使用并离线复习。"],
        ]
      : [
          ["在浏览器菜单里找到安装入口", "Chrome、Edge 等浏览器通常在右上角菜单中有「安装应用」或「添加到主屏幕」。"],
          ["确认安装", "安装后像普通 App 一样从桌面或启动台打开。"],
          ["打开一次后再离线使用", "首次打开需要联网加载词库，之后 Service Worker 会缓存全部内容。"],
        ];
    openOverlay(
      `<div class="backdrop" data-overlay-backdrop>
        <section class="sheet install-sheet" role="dialog" aria-modal="true" aria-labelledby="installTitle" tabindex="-1">
          <div class="sheet-grip" aria-hidden="true"></div>
          <button class="sheet-close" type="button" data-overlay-close aria-label="关闭安装说明">${icon("x")}</button>
          <div class="modal-icon" style="margin-left:0">${icon("share")}</div>
          <h2 class="modal-title" id="installTitle" style="text-align:left">把硕英放到主屏幕</h2>
          <p class="modal-desc" style="text-align:left">安装后像原生 App 一样全屏打开；首次加载完成，断网也能继续背单词。</p>
          <div class="install-steps">
            ${steps.map((step, index) => `<div class="install-step"><span class="step-number">${index + 1}</span><p>${step[0]}<br /><span style="color:var(--muted)">${step[1]}</span></p></div>`).join("")}
          </div>
          <button class="btn btn--primary btn--full" type="button" data-overlay-close>知道了</button>
        </section>
      </div>`,
      { focusSelector: ".sheet" }
    );
  }

  function showConfirm(options) {
    confirmAction = typeof options.onConfirm === "function" ? options.onConfirm : null;
    const tone = options.tone === "coral" ? " modal-icon--coral" : "";
    const confirmTone = options.tone === "coral" ? "btn--danger" : "btn--primary";
    openOverlay(
      `<div class="modal-backdrop" data-overlay-backdrop>
        <section class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmDesc" tabindex="-1">
          <div class="modal-icon${tone}" aria-hidden="true">${icon(options.icon || "leaf")}</div>
          <h2 class="modal-title" id="confirmTitle">${escapeHtml(options.title || "确认操作")}</h2>
          <p class="modal-desc" id="confirmDesc">${escapeHtml(options.desc || "")}</p>
          <div class="modal-actions">
            <button class="btn btn--secondary" type="button" data-confirm="no">${escapeHtml(options.cancelLabel || "取消")}</button>
            <button class="btn ${confirmTone}" type="button" data-confirm="yes">${escapeHtml(options.confirmLabel || "确认")}</button>
          </div>
        </section>
      </div>`,
      { focusSelector: "[data-confirm='no']" }
    );
  }

  function handleOverlayClick(event) {
    const backdrop = event.target.closest("[data-overlay-backdrop]");
    if (backdrop && event.target === backdrop) {
      closeOverlay();
      return;
    }
    if (event.target.closest("[data-overlay-close]")) {
      closeOverlay();
      return;
    }
    const confirmButton = event.target.closest("[data-confirm]");
    if (confirmButton) {
      const shouldRun = confirmButton.dataset.confirm === "yes";
      const action = confirmAction;
      closeOverlay({ restoreFocus: false });
      if (shouldRun && action) action();
      return;
    }
    const detailButton = event.target.closest("[data-detail-action]");
    if (detailButton) {
      const action = detailButton.dataset.detailAction;
      const id = app.detailId;
      const word = wordMap.get(id);
      if (!word) return;
      if (action === "star") {
        if (state.stars[id]) delete state.stars[id];
        else state.stars[id] = true;
        saveState();
        app.viewDirty = true;
        refreshDetailOverlay();
        showToast(state.stars[id] ? "已收藏，可在首页「我的收藏」中回看" : "已取消收藏");
      } else if (action === "speak") {
        speakWord(word, detailButton);
      } else if (action === "master") {
        const now = Date.now();
        const previous = state.progress[id];
        state.progress[id] = {
          level: 6,
          due: now + INTERVALS[5] * DAY_MS,
          reps: Math.max(1, previous?.reps || 0),
          lapses: previous?.lapses || 0,
          first: previous?.first || now,
          last: now,
        };
        saveState();
        app.viewDirty = true;
        refreshDetailOverlay();
        showToast("已标为掌握，60 天后会再提醒你复习");
      } else if (action === "reset") {
        delete state.progress[id];
        saveState();
        app.viewDirty = true;
        refreshDetailOverlay();
        showToast("已移出记忆计划，下次会像新词一样出现");
      } else if (action === "study") {
        closeOverlay({ restoreFocus: false, skipRefresh: true });
        startSession("single", { id });
      }
    }
  }

  function showToast(message, duration = 2600) {
    window.clearTimeout(toastTimer);
    el.toast.textContent = message;
    el.toast.classList.add("is-visible");
    toastTimer = window.setTimeout(() => {
      el.toast.classList.remove("is-visible");
    }, duration);
  }

  /* ------------------------------------------------------------------------
     Text to speech
     ------------------------------------------------------------------------ */

  function speakWord(word, button = null) {
    if (!word) return;
    if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
      if (button) showToast("这台设备暂时不支持语音朗读");
      return;
    }
    const text = word.word.replace(/\//g, " or ").replace(/\s+/g, " ").trim();
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      utterance.rate = 0.88;
      utterance.pitch = 1;
      const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
      const preferred =
        voices.find((voice) => voice.lang === "en-US" && /Samantha|Alex|Ava|Allison|Susan/i.test(voice.name)) ||
        voices.find((voice) => voice.lang === "en-US") ||
        voices.find((voice) => /^en/i.test(voice.lang));
      if (preferred) utterance.voice = preferred;
      if (button) {
        let timer = null;
        const stopPulse = () => {
          button.classList.remove("is-speaking");
          window.clearTimeout(timer);
        };
        button.classList.add("is-speaking");
        utterance.onend = stopPulse;
        utterance.onerror = stopPulse;
        timer = window.setTimeout(stopPulse, Math.max(2500, text.length * 110));
      }
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      if (button) showToast("朗读没有成功，请再试一次");
    }
  }

  /* ------------------------------------------------------------------------
     Study session
     ------------------------------------------------------------------------ */

  function cloneStudySession(session) {
    return {
      ...session,
      queue: [...session.queue],
      done: new Set(session.done),
      targetIds: new Set(session.targetIds),
      attemptedIds: new Set(session.attemptedIds),
      counts: { ...session.counts },
      lastUndo: null,
    };
  }

  function currentStudyWord() {
    const session = app.study;
    if (!session || session.phase !== "cards") return null;
    const id = session.queue[session.pos];
    return Number.isInteger(id) ? wordMap.get(id) : null;
  }

  function modeTitle(mode) {
    if (mode === "extra") return "加练一组";
    if (mode === "single") return "单词精学";
    return "今日复习";
  }

  function studyTopbarHTML(session) {
    const total = session.targetIds.size;
    const completed = session.done.size;
    const progress = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 100;
    return `
      <header class="study-top">
        <button class="study-icon-button" type="button" data-study-close aria-label="退出复习">${icon("x")}</button>
        <div class="study-progress">
          <div class="study-progress-top"><b>${modeTitle(session.mode)}</b><span>${completed} / ${total}</span></div>
          <div class="study-progress-track" role="progressbar" aria-label="本组完成进度" aria-valuemin="0" aria-valuemax="${Math.max(total, 1)}" aria-valuenow="${completed}"><i style="width:${progress}%"></i></div>
        </div>
        <button class="study-icon-button" type="button" data-study-undo aria-label="撤销上一次评分" title="撤销上一次评分" ${session.lastUndo ? "" : "disabled"}>${icon("undo")}</button>
      </header>`;
  }

  function renderStudy(options = {}) {
    if (!app.study) {
      el.study.hidden = true;
      el.study.innerHTML = "";
      syncScrollLock();
      return;
    }
    const session = app.study;
    rollDay();
    if (session.phase === "cards" && session.pos >= session.queue.length) {
      if (session.targetIds.size === 0 || session.done.size >= session.targetIds.size) {
        session.phase = "summary";
      }
    }
    el.study.hidden = false;
    if (session.phase === "summary" || session.targetIds.size === 0) {
      el.study.innerHTML = studyTopbarHTML(session) + summaryHTML(session);
      syncScrollLock();
      if (options.focusCard) {
        requestAnimationFrame(() => {
          const target = el.study.querySelector(
            ".summary-actions .btn--primary, .summary-actions .btn, .study-icon-button"
          );
          if (target) target.focus({ preventScroll: true });
        });
      }
      return;
    }
    const id = session.queue[session.pos];
    const word = wordMap.get(id);
    if (!word) {
      session.phase = "summary";
      renderStudy(options);
      return;
    }
    const record = state.progress[id];
    const status = getStatus(id);
    const attempted = session.attemptedIds.has(id);
    let badge = "new";
    let badgeLabel = "新词";
    if (attempted || status === "learning") {
      badge = "relearn";
      badgeLabel = "再巩固";
    } else if (session.mode === "single") {
      badge = "single";
      badgeLabel = "单词精学";
    } else if (record && record.reps > 0) {
      badge = "review";
      badgeLabel = "到期复习";
    }
    const wordClass =
      word.word.length > 17 ? " is-very-long" : word.word.length > 12 ? " is-long" : "";
    const studiedBefore =
      record && record.reps
        ? `已学习 ${record.reps} 次 · 下次约在 ${dueLabel(record)}`
        : "第一次遇见 · 慢慢来，记住它";
    const revealed = session.revealed;
    const answer = word.senses
      .map(
        (sense) =>
          `<div class="answer-sense"><span class="answer-pos">${escapeHtml(sense.pos)}</span><p class="answer-def">${escapeHtml(sense.def)}</p></div>`
      )
      .join("");
    const cardHTML = `
      <div class="study-card-area" id="studyCardArea">
        <article class="study-card${revealed ? " is-revealed" : ""}${options.animateCard ? " is-entering" : ""}" id="studyCard" tabindex="0" aria-label="${escapeHtml(word.word)}，${revealed ? "已显示释义" : "轻点查看释义"}" aria-expanded="${revealed}">
          <span class="swipe-hint swipe-hint--yes" aria-hidden="true">认识</span>
          <span class="swipe-hint swipe-hint--no" aria-hidden="true">不认识</span>
          <div class="card-top">
            <span class="card-badge card-badge--${badge}">${badgeLabel}</span>
            <span class="card-count">大纲 · p.${word.page}</span>
          </div>
          <div class="card-word-row">
            <h1 class="card-word${wordClass}">${escapeHtml(word.word)}</h1>
            <button class="speak-button" type="button" data-study-speak aria-label="朗读 ${escapeHtml(word.word)}">${icon("speaker")}</button>
          </div>
          <div class="card-rule"></div>
          ${
            revealed
              ? `<div class="answer">
                  <div class="answer-label">词义</div>
                  ${answer}
                  <div class="answer-foot">${icon("leaf")}<span>${escapeHtml(studiedBefore)}</span></div>
                </div>`
              : `<div class="card-hint">${icon("eye")}<span>轻点卡片，查看词义</span><span class="keycap">Space</span></div>`
          }
        </article>
      </div>`;
    const actionsHTML = revealed
      ? `<div class="rating-row" role="group" aria-label="评价记忆程度">
          <button class="rate-button rate-button--forgot" type="button" data-rate="forgot">不认识<small>本组再见</small></button>
          <button class="rate-button rate-button--fuzzy" type="button" data-rate="fuzzy">模糊<small>稍后再看</small></button>
          <button class="rate-button rate-button--know" type="button" data-rate="know">认识<small>${knowPreview(record)}</small></button>
        </div>`
      : `<button class="reveal-button" type="button" data-reveal>${icon("eye")}<span>查看释义</span><span class="keycap">Space</span></button>`;
    el.study.innerHTML = studyTopbarHTML(session) + `<div class="study-main">${cardHTML}<div class="study-actions">${actionsHTML}</div></div>`;
    syncScrollLock();
    bindSwipe();
    if (options.focusCard) {
      requestAnimationFrame(() => {
        const card = $("#studyCard");
        if (card) card.focus({ preventScroll: true });
      });
    }
  }

  function summaryHTML(session) {
    const totalUnique = session.targetIds.size;
    const counts = session.counts;
    const studiedToday = state.daily.seenIds.length;
    const goal = state.settings.goal;
    const due = dueWordIds().length;
    const newLeft = remainingNewCount();
    const unlearned = unlearnedCount();
    const canAdd = unlearned > 0;
    const extraLabel =
      unlearned > 0
        ? `再加练 ${Math.min(10, unlearned)} 个新词`
        : "去词库自由回顾";
    let title;
    let desc;
    if (session.askCount === 0) {
      title = unlearned === 0 ? "词库已经走完一遍" : "今天的任务已清空";
      desc =
        unlearned === 0
          ? "所有词条都已进入你的记忆节奏。去词库随意翻翻，或者明天再按时重逢。"
          : "现在没有到期复习或待学新词。想多走一步，可以从容加练一组。";
    } else if (session.mode === "single") {
      title = "这个词，记住了";
      desc = "它已经进入你的记忆节奏，下次复习会按你的熟悉程度自动安排。";
    } else if (studiedToday >= goal) {
      title = "今日目标，达成";
      desc = `这一组完成了 ${totalUnique} 个单词。记忆不是一次完成，而是按时重逢；明天记得回来复习。`;
    } else {
      title = session.mode === "extra" ? "这一组，收工" : "这一组完成了";
      desc = `这一组完成了 ${totalUnique} 个单词。离今天的目标还差 ${Math.max(0, goal - studiedToday)} 个，可以继续加练，也可以先休息。`;
    }
    const stats =
      session.askCount === 0
        ? [
            [studiedToday, "今日已学"],
            [due, "待复习"],
            [newLeft, "待新词"],
          ]
        : [
            [counts.know, "记住的次数"],
            [counts.fuzzy, "模糊的次数"],
            [counts.forgot, "不认识的次数"],
          ];
    const primaryAction = canAdd
      ? `<button class="btn btn--primary btn--full" type="button" data-study-extra>${icon("leaf")}${extraLabel}</button>`
      : `<button class="btn btn--primary btn--full" type="button" data-action="study-library">${icon("book")}去词库自由回顾</button>`;
    return `
      <div class="summary-screen">
        <div class="summary-emblem" aria-hidden="true">${icon("check")}</div>
        <h2 class="summary-title">${title}</h2>
        <p class="summary-desc">${escapeHtml(desc)}</p>
        <div class="summary-grid">
          ${stats.map(([value, label]) => `<div class="summary-stat"><strong>${numberFormat(value)}</strong><span>${label}</span></div>`).join("")}
        </div>
        <div class="summary-actions">
          ${primaryAction}
          <button class="btn btn--secondary btn--full" type="button" data-action="study-home">回到今日</button>
        </div>
      </div>`;
  }

  function startSession(mode = "normal", options = {}) {
    rollDay();
    if (el.overlayRoot.innerHTML) closeOverlay({ restoreFocus: false, skipRefresh: true });
    if (mode === "extra") {
      if (unlearnedCount() === 0) {
        showToast("词库里的词都已经学过了");
        return;
      }
      state.daily.extraNew += 10;
      saveState();
    }
    let queue;
    if (mode === "single") {
      if (!wordMap.has(options.id)) return;
      queue = [options.id];
    } else {
      queue = buildQueue();
    }
    app.study = {
      mode,
      queue: [...queue],
      pos: 0,
      done: new Set(),
      targetIds: new Set(queue),
      counts: { know: 0, fuzzy: 0, forgot: 0 },
      attemptedIds: new Set(),
      askCount: 0,
      startedAt: Date.now(),
      lastUndo: null,
      revealed: false,
      phase: "cards",
      completedAt: null,
      suppressClickUntil: 0,
    };
    el.study.classList.remove("is-entering");
    void el.study.offsetWidth;
    el.study.classList.add("is-entering");
    // Move keyboard focus into the session so Space reveals the card instead of
    // activating the (now covered) home button again.
    renderStudy({ animateCard: queue.length > 0, focusCard: true });
    if (state.settings.autoSpeak && queue.length > 0) {
      window.setTimeout(() => {
        const word = currentStudyWord();
        if (word) speakWord(word);
      }, 260);
    }
  }

  function revealCurrent(options = {}) {
    const session = app.study;
    if (!session || session.phase !== "cards" || session.revealed) return;
    session.revealed = true;
    renderStudy({ animateCard: false, focusCard: Boolean(options.focusCard) });
  }

  function rateCurrent(rating, options = {}) {
    const session = app.study;
    if (!session || session.phase !== "cards" || !session.revealed) return;
    const id = session.queue[session.pos];
    const word = wordMap.get(id);
    if (!word || !["know", "fuzzy", "forgot"].includes(rating)) return;
    rollDay();
    const beforeState = clone(state);
    const beforeSession = cloneStudySession(session);
    const now = Date.now();
    const previous = state.progress[id] ? { ...state.progress[id] } : null;

    if (!state.daily.seenIds.includes(id)) state.daily.seenIds.push(id);
    if ((!previous || !previous.reps) && !state.daily.newIds.includes(id)) state.daily.newIds.push(id);
    state.daily.answers += 1;
    if (rating === "know") state.daily.remember += 1;
    else if (rating === "fuzzy") state.daily.fuzzy += 1;
    else state.daily.forgot += 1;
    state.daily.lastAt = now;
    state.stats.totalReviews += 1;
    if (rating === "know") state.stats.totalRemembered += 1;

    const rec = previous
      ? { ...previous }
      : { level: 0, due: now, reps: 0, lapses: 0, first: now, last: now };
    rec.reps = (rec.reps || 0) + 1;
    rec.last = now;
    if (rating === "know") {
      rec.level = Math.min(8, (rec.level || 0) + 1);
      rec.due = now + INTERVALS[rec.level - 1] * DAY_MS;
    } else if (rating === "fuzzy") {
      rec.level = rec.level >= 1 ? Math.max(0, rec.level - 1) : 0;
      rec.due = now + 10 * MINUTE_MS;
    } else {
      rec.level = 0;
      rec.due = now;
      rec.lapses = (rec.lapses || 0) + 1;
    }
    state.progress[id] = rec;

    session.counts[rating] += 1;
    session.askCount += 1;
    session.attemptedIds.add(id);
    session.lastUndo = { state: beforeState, study: beforeSession };
    if (rating === "know") {
      session.done.add(id);
    } else {
      session.queue.push(id);
    }
    session.pos += 1;
    if (session.done.size >= session.targetIds.size) {
      session.phase = "summary";
      session.completedAt = now;
    } else {
      session.revealed = false;
    }
    saveState();
    renderStudy({ animateCard: true, focusCard: Boolean(options.focusCard) });
    if (state.settings.autoSpeak && session.phase === "cards") {
      window.setTimeout(() => {
        const nextWord = currentStudyWord();
        if (nextWord) speakWord(nextWord);
      }, 300);
    }
  }

  function undoLast() {
    const session = app.study;
    if (!session || !session.lastUndo) return;
    const undo = session.lastUndo;
    state = undo.state;
    const restored = { ...undo.study, lastUndo: null };
    app.study = restored;
    saveState();
    renderStudy({ animateCard: false, focusCard: false });
    showToast("已撤销上一次评分");
  }

  function closeOrConfirmStudy() {
    const session = app.study;
    if (!session) return;
    if (session.askCount === 0 || session.phase === "summary") {
      exitStudy();
      return;
    }
    showConfirm({
      icon: "leaf",
      title: "先学到这里？",
      desc: "已作答的记录会保存在这台设备上。下次打开时，到期的词会按新的记忆节奏继续出现。",
      confirmLabel: "保存并退出",
      cancelLabel: "继续学习",
      onConfirm: exitStudy,
    });
  }

  function exitStudy() {
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (error) {
        /* no-op */
      }
    }
    app.study = null;
    el.study.hidden = true;
    el.study.innerHTML = "";
    el.study.classList.remove("is-entering");
    syncScrollLock();
    if (app.tab === "library") renderView({ preserveScroll: true });
    else renderView({ preserveScroll: false });
  }

  function bindSwipe() {
    const card = $("#studyCard");
    if (!card || !app.study || !app.study.revealed) return;
    let drag = null;

    card.addEventListener("pointerdown", (event) => {
      if (!app.study || !app.study.revealed || app.study.phase !== "cards") return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (event.target.closest("button")) return;
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, moved: false, vertical: false };
    });

    card.addEventListener(
      "pointermove",
      (event) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved && !drag.vertical) {
          if (Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) {
            drag.vertical = true;
            return;
          }
          if (Math.abs(dx) > 6) {
            drag.moved = true;
            try {
              card.setPointerCapture(event.pointerId);
            } catch (error) {
              /* pointer capture is best-effort */
            }
          }
        }
        if (drag.vertical || !drag.moved) return;
        drag.dx = dx;
        if (event.cancelable) event.preventDefault();
        card.classList.add("is-dragging");
        card.classList.remove("is-snapping");
        card.style.transform = `translate3d(${dx}px, 0, 0) rotate(${(dx / 28).toFixed(2)}deg)`;
        const yes = card.querySelector(".swipe-hint--yes");
        const no = card.querySelector(".swipe-hint--no");
        if (yes) yes.style.opacity = String(Math.max(0, Math.min(0.95, dx / 88)));
        if (no) no.style.opacity = String(Math.max(0, Math.min(0.95, -dx / 88)));
      },
      { passive: false }
    );

    const endDrag = (event, cancelled) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const info = drag;
      drag = null;
      if (!info.moved) return;
      card.classList.remove("is-dragging");
      card.classList.add("is-snapping");
      const dx = cancelled ? 0 : info.dx;
      const horizontalIntent = Math.abs(dx) > 82 && Math.abs(dx) > Math.abs(event.clientY - info.y) * 1.35;
      if (!cancelled && horizontalIntent) {
        if (app.study) app.study.suppressClickUntil = Date.now() + 420;
        if (dx > 0) rateCurrent("know");
        else rateCurrent("forgot");
      } else {
        card.style.transform = "";
        const yes = card.querySelector(".swipe-hint--yes");
        const no = card.querySelector(".swipe-hint--no");
        if (yes) yes.style.opacity = "0";
        if (no) no.style.opacity = "0";
      }
    };
    card.addEventListener("pointerup", (event) => endDrag(event, false));
    card.addEventListener("pointercancel", (event) => endDrag(event, true));
  }

  function handleStudyClick(event) {
    if (!app.study) return;
    if (event.target.closest("[data-study-close]")) {
      closeOrConfirmStudy();
      return;
    }
    if (event.target.closest("[data-study-undo]")) {
      undoLast();
      return;
    }
    if (event.target.closest("[data-study-extra]")) {
      startSession("extra");
      return;
    }
    const homeButton = event.target.closest('[data-action="study-home"]');
    if (homeButton) {
      app.tab = "home";
      exitStudy();
      return;
    }
    const libraryButton = event.target.closest('[data-action="study-library"]');
    if (libraryButton) {
      app.study = null;
      el.study.hidden = true;
      el.study.innerHTML = "";
      syncScrollLock();
      app.tab = "library";
      app.library = { query: "", filter: "all", letter: "all", limit: PAGE_SIZE };
      renderView({ preserveScroll: false });
      return;
    }
    const rateButton = event.target.closest("[data-rate]");
    if (rateButton) {
      if (app.study.suppressClickUntil && Date.now() < app.study.suppressClickUntil) return;
      rateCurrent(rateButton.dataset.rate, { focusCard: false });
      return;
    }
    if (event.target.closest("[data-reveal]")) {
      revealCurrent({ focusCard: false });
      return;
    }
    const speakButton = event.target.closest("[data-study-speak]");
    if (speakButton) {
      speakWord(currentStudyWord(), speakButton);
      return;
    }
    const card = event.target.closest("#studyCard");
    if (card && !event.target.closest("button")) {
      if (app.study.suppressClickUntil && Date.now() < app.study.suppressClickUntil) return;
      if (!app.study.revealed) revealCurrent({ focusCard: false });
    }
  }

  /* ------------------------------------------------------------------------
     Backups, settings and view actions
     ------------------------------------------------------------------------ */

  function exportBackup() {
    rollDay();
    const payload = {
      app: "shuoying",
      backupVersion: 1,
      exportedAt: new Date().toISOString(),
      wordCount: words.length,
      state,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `shuoying-backup-${localDateKey()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast("学习备份已导出，可在「文件」中保存或分享");
  }

  function importBackupFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const payload = JSON.parse(String(reader.result));
        const rawState = payload && payload.app === "shuoying" && payload.state ? payload.state : payload;
        const restored = sanitizeState(rawState);
        if (!restored) throw new Error("invalid state");
        const importedCount = Object.keys(restored.progress).length;
        state = restored;
        rollDay();
        saveState();
        if (el.overlayRoot.innerHTML) closeOverlay({ restoreFocus: false });
        renderView({ preserveScroll: false });
        showToast(`恢复成功：${numberFormat(importedCount)} 个词的学习记录已恢复`);
      } catch (error) {
        showToast("备份文件无法读取，请确认选择的是硕英导出的 JSON 文件");
      }
    };
    reader.onerror = () => showToast("读取备份文件失败，请再试一次");
    reader.readAsText(file);
  }

  function confirmResetProgress() {
    showConfirm({
      icon: "trash",
      tone: "coral",
      title: "重置全部学习进度？",
      desc: "记忆记录、复习安排、收藏、错词本和统计都会清空，且无法恢复。每日目标、每日新词和自动发音设置会保留。建议先导出备份。",
      confirmLabel: "确认重置",
      cancelLabel: "再想想",
      onConfirm: () => {
        const settings = { ...state.settings };
        const ui = { ...state.ui };
        state = createDefaultState();
        state.settings = settings;
        state.ui = ui;
        saveState();
        renderView({ preserveScroll: false });
        showToast("学习进度已重置，可以重新开始了");
      },
    });
  }

  function adjustSetting(key, delta) {
    if (key === "goal") {
      const value = Math.min(100, Math.max(10, state.settings.goal + delta));
      if (value !== state.settings.goal) {
        state.settings.goal = value;
        saveState();
        renderView({ preserveScroll: true });
      }
    } else if (key === "newPerDay") {
      const value = Math.min(50, Math.max(5, state.settings.newPerDay + delta));
      if (value !== state.settings.newPerDay) {
        state.settings.newPerDay = value;
        saveState();
        renderView({ preserveScroll: true });
      }
    }
  }

  function toggleSetting(key) {
    if (key === "autoSpeak") {
      state.settings.autoSpeak = !state.settings.autoSpeak;
      saveState();
      renderView({ preserveScroll: true });
      showToast(state.settings.autoSpeak ? "已开启自动发音" : "已关闭自动发音");
    }
  }

  function openLibraryWithFilter(filter) {
    app.tab = "library";
    app.library = { query: "", filter: filter || "all", letter: "all", limit: PAGE_SIZE };
    renderView({ preserveScroll: false });
  }

  function handleViewClick(event) {
    const actionEl = event.target.closest("[data-action]");
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === "home-primary") {
        const remaining = dueWordIds().length + remainingNewCount();
        if (remaining > 0) startSession("normal");
        else if (unlearnedCount() > 0) startSession("extra");
        else switchTab("library", { resetFilters: true });
        return;
      }
      if (action === "open-library") {
        openLibraryWithFilter(actionEl.dataset.filter || "all");
        return;
      }
      if (action === "install-help") {
        openInstallHelp();
        return;
      }
      if (action === "dismiss-install") {
        state.ui.installDismissed = true;
        saveState();
        renderView({ preserveScroll: true });
        return;
      }
      if (action === "clear-search") {
        app.library.query = "";
        app.library.limit = PAGE_SIZE;
        renderView({ preserveScroll: true, focusSearch: true });
        return;
      }
      if (action === "clear-library-filters") {
        app.library = { query: "", filter: "all", letter: "all", limit: PAGE_SIZE };
        renderView({ preserveScroll: false });
        return;
      }
      if (action === "random-word") {
        const pool = getFilteredWords();
        const source = pool.length ? pool : words;
        if (source.length) openDetail(source[Math.floor(Math.random() * source.length)].id);
        return;
      }
      if (action === "export-data") {
        exportBackup();
        return;
      }
      if (action === "import-data") {
        el.importFile.value = "";
        el.importFile.click();
        return;
      }
      if (action === "reset-progress") {
        confirmResetProgress();
        return;
      }
    }
    const stepButton = event.target.closest("[data-step-setting]");
    if (stepButton) {
      adjustSetting(stepButton.dataset.stepSetting, Number(stepButton.dataset.delta));
      return;
    }
    const toggleButton = event.target.closest("[data-toggle-setting]");
    if (toggleButton) {
      toggleSetting(toggleButton.dataset.toggleSetting);
      return;
    }
    const filterButton = event.target.closest("[data-filter]");
    if (filterButton) {
      app.library.filter = filterButton.dataset.filter;
      app.library.limit = PAGE_SIZE;
      renderView({ preserveScroll: false });
      return;
    }
    const letterButton = event.target.closest("[data-letter]");
    if (letterButton) {
      app.library.letter = letterButton.dataset.letter;
      app.library.limit = PAGE_SIZE;
      renderView({ preserveScroll: false });
      return;
    }
    const row = event.target.closest("[data-word-id]");
    if (row) {
      openDetail(Number(row.dataset.wordId));
      return;
    }
    if (event.target.closest("#loadMore")) {
      app.library.limit += PAGE_SIZE;
      renderLibraryResults();
    }
  }

  function handleViewInput(event) {
    if (event.target.id !== "searchInput") return;
    app.library.query = event.target.value;
    app.library.limit = PAGE_SIZE;
    renderLibraryResults();
  }

  function handleViewKeydown(event) {
    if (event.target.id !== "searchInput") return;
    if (event.key === "Escape" && app.library.query) {
      event.preventDefault();
      app.library.query = "";
      app.library.limit = PAGE_SIZE;
      renderView({ preserveScroll: true, focusSearch: true });
    }
  }

  function handleTabbarClick(event) {
    const button = event.target.closest(".tab");
    if (!button) return;
    switchTab(button.dataset.tab);
  }

  function trapOverlayFocus(event) {
    const focusable = Array.from(
      el.overlayRoot.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter((node) => node.offsetParent !== null || node === document.activeElement);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !el.overlayRoot.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !el.overlayRoot.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleGlobalKeydown(event) {
    if (el.overlayRoot.innerHTML) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeOverlay();
      } else if (event.key === "Tab") {
        trapOverlayFocus(event);
      }
      return;
    }
    const session = app.study;
    if (session) {
      const tag = (event.target.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || event.target.isContentEditable;
      if (typing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeOrConfirmStudy();
        return;
      }
      if (session.phase === "summary") return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undoLast();
        return;
      }
      const onButton = Boolean(event.target.closest && event.target.closest("button"));
      if ((event.key === " " || event.code === "Space") && !onButton) {
        event.preventDefault();
        if (!session.revealed) revealCurrent({ focusCard: true });
        return;
      }
      if (session.revealed) {
        const ratingByKey = {
          "1": "forgot",
          "2": "fuzzy",
          "3": "know",
          ArrowLeft: "forgot",
          ArrowUp: "fuzzy",
          ArrowRight: "know",
        };
        const rating = ratingByKey[event.key];
        if (rating) {
          event.preventDefault();
          rateCurrent(rating, { focusCard: true });
        }
      }
      return;
    }
    if (event.key === "/" && app.tab === "library" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const input = $("#searchInput");
      if (input && document.activeElement !== input) {
        event.preventDefault();
        input.focus();
      }
    }
  }

  function setupEventListeners() {
    el.tabbar.addEventListener("click", handleTabbarClick);
    el.view.addEventListener("click", handleViewClick);
    el.view.addEventListener("input", handleViewInput);
    el.view.addEventListener("keydown", handleViewKeydown);
    el.study.addEventListener("click", handleStudyClick);
    el.overlayRoot.addEventListener("click", handleOverlayClick);
    el.importFile.addEventListener("change", (event) => {
      const file = event.target.files && event.target.files[0];
      importBackupFile(file);
    });
    window.addEventListener("keydown", handleGlobalKeydown);
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    if (isNativeApp()) return;
    const register = () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        /* Offline mode needs HTTPS or localhost; the app still works online without it. */
      });
    };
    // boot() finishes after the page has loaded, at which point a new "load"
    // listener would never fire. Register immediately in that case.
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }

  function renderFatal(error) {
    el.loading.hidden = true;
    el.mainApp.hidden = true;
    const wrapper = document.createElement("div");
    wrapper.className = "fatal-screen";
    const mark = document.createElement("div");
    mark.className = "loading-mark";
    mark.textContent = "硕";
    const title = document.createElement("h1");
    title.textContent = "词库没有加载成功";
    const desc = document.createElement("p");
    desc.textContent = "请检查网络连接后重新打开。如果已经安装到主屏幕，也可以完全关闭后再试一次。";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--primary";
    retry.textContent = "重新加载";
    retry.addEventListener("click", () => window.location.reload());
    wrapper.append(mark, title, desc, retry);
    el.app.prepend(wrapper);
  }

  async function boot() {
    el.app = $("#app");
    el.loading = $("#loading");
    el.mainApp = $("#mainApp");
    el.view = $("#view");
    el.study = $("#study");
    el.tabbar = $(".tabbar");
    el.overlayRoot = $("#overlayRoot");
    el.toast = $("#toast");
    el.importFile = $("#importFile");

    try {
      await loadData();
    } catch (error) {
      renderFatal(error);
      return;
    }
    state = loadState();
    rollDay();
    setupEventListeners();
    el.loading.hidden = true;
    el.mainApp.hidden = false;
    const params = new URLSearchParams(window.location.search);
    if (params.get("action") === "library") {
      app.tab = "library";
    } else if (params.get("action") === "review") {
      app.tab = "home";
    }
    renderView();
    if (params.get("action") === "review") {
      history.replaceState(null, "", window.location.pathname + window.location.hash);
      window.setTimeout(() => startSession("normal"), 160);
    } else if (params.get("action") === "library") {
      history.replaceState(null, "", window.location.pathname + window.location.hash);
    }
    registerServiceWorker();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
