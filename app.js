(function () {
  "use strict";

  const HOURLY_WAGE_YEN = 1500;
  const OVERDUE_THRESHOLD_MS = 10 * 60 * 60 * 1000;
  const BASE_PAGE_TITLE = "ワーク・ポータル｜動画訂正チャット・勤務時間管理";
  const ROOM_STATUS_ORDER = { open: 0, in_progress: 1, done: 2 };

  const ROOM_STATUS_LABEL = {
    open: "未対応",
    in_progress: "対応中",
    done: "完了"
  };

  const MSG_STATUS_LABEL = {
    unread: "未読",
    in_progress: "対応中",
    done: "完了"
  };

  const TIMER_STATUS_LABEL = {
    idle: "待機中",
    working: "勤務中",
    paused: "休憩中",
    done: "終了済み"
  };

  const FIX_STATUS_LABEL = {
    pending: "承認待ち",
    approved: "承認済み",
    rejected: "却下"
  };

  const state = {
    configured: false,
    app: null,
    auth: null,
    db: null,
    user: null,
    profile: null,
    activeTab: "timer",
    roomFilter: "active",
    roomSearch: "",
    activeRoomId: null,
    rooms: [],
    messages: [],
    timeLogs: [],
    members: [],
    timerTickId: null,
    unsubs: [],
    roomMsgUnsub: null,
    toastTimerId: null
  };

  const els = {};

  function cacheElements() {
    const ids = [
      "boot-screen", "auth-screen", "profile-error-screen", "profile-error-text",
      "profile-retry-btn", "profile-logout-btn", "app-shell",
      "setup-notice", "login-form", "login-email", "login-password", "login-error", "login-submit", "login-google-btn",
      "header-user-name", "header-user-role", "logout-btn", "main-nav",
      "nav-chat-badge", "nav-fix-badge",
      "view-owner-home", "view-timer", "view-chat", "view-sheet",
      "home-new-room-btn", "home-overdue-alert", "home-overdue-text",
      "kpi-working-count", "kpi-unread-count", "kpi-fix-count",
      "home-working-list", "home-unread-list", "home-fix-list",
      "timer-overdue-alert", "timer-status-badge", "timer-date-label", "timer-display",
      "timer-start-text", "timer-pause-text", "timer-memo-input",
      "btn-timer-start", "btn-timer-pause", "btn-timer-resume", "btn-timer-stop",
      "timer-error", "timer-recent-list",
      "chat-new-room-btn", "chat-workspace", "chat-search-input", "chat-room-list",
      "chat-empty-state", "chat-active-panel", "chat-back-btn",
      "active-room-title", "active-room-status-pill", "active-room-staff", "active-room-url",
      "active-room-owner-controls", "active-room-status-select",
      "chat-messages", "chat-send-form", "chat-timestamp-input", "chat-body-input",
      "chat-send-btn", "chat-send-error",
      "sheet-title", "sheet-desc", "sheet-export-csv", "sheet-month-input",
      "sheet-staff-filter-wrap", "sheet-staff-filter", "sheet-total-time", "sheet-total-wage",
      "sheet-total-count", "sheet-pending-fix", "sheet-member-summary",
      "th-staff-col", "sheet-table-body", "sheet-empty-text",
      "room-modal", "room-create-form", "room-title-input", "room-url-input",
      "room-staff-field", "room-staff-select", "room-first-ts-input",
      "room-first-body-input", "room-create-error", "room-create-submit",
      "fix-modal", "fix-request-form", "fix-log-id", "fix-log-summary",
      "fix-minutes-input", "fix-reason-input", "fix-request-error", "fix-request-submit",
      "toast"
    ];
    for (const id of ids) {
      els[id] = document.getElementById(id);
    }
  }

  /* ---------- ユーティリティ ---------- */

  function serverTimestamp() {
    return window.firebase.firestore.FieldValue.serverTimestamp();
  }

  function increment(n) {
    return window.firebase.firestore.FieldValue.increment(n);
  }

  function isOwner() {
    return Boolean(state.profile && state.profile.role === "owner");
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showScreen(name) {
    els["boot-screen"].classList.toggle("hidden", name !== "boot");
    els["auth-screen"].classList.toggle("hidden", name !== "auth");
    els["profile-error-screen"].classList.toggle("hidden", name !== "profile-error");
    els["app-shell"].classList.toggle("hidden", name !== "app");
  }

  function showError(targetEl, msg) {
    if (!targetEl) return;
    if (!msg) {
      targetEl.textContent = "";
      targetEl.classList.add("hidden");
    } else {
      targetEl.textContent = msg;
      targetEl.classList.remove("hidden");
    }
  }

  function toast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    if (state.toastTimerId) clearTimeout(state.toastTimerId);
    state.toastTimerId = setTimeout(() => {
      els.toast.classList.add("hidden");
    }, 2800);
  }

  function sanitizeUrl(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.href;
      }
      return "";
    } catch {
      return "";
    }
  }

  function csvCell(value) {
    let str = String(value ?? "");
    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    return '"' + str.replace(/"/g, '""') + '"';
  }

  function toDateObj(ts) {
    if (!ts) return null;
    if (typeof ts.toDate === "function") return ts.toDate();
    if (ts instanceof Date) return ts;
    if (typeof ts === "number") return new Date(ts);
    if (typeof ts.seconds === "number") return new Date(ts.seconds * 1000);
    return null;
  }

  function toMillis(ts) {
    const d = toDateObj(ts);
    return d ? d.getTime() : 0;
  }

  function formatJstDateKey(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    return `${map.year}-${map.month}-${map.day}`;
  }

  function formatJstMonthKey(date = new Date()) {
    return formatJstDateKey(date).slice(0, 7);
  }

  function formatTimeHM(ts) {
    const d = toDateObj(ts);
    if (!d) return "--:--";
    return new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(d);
  }

  function formatDateTimeShort(ts) {
    const d = toDateObj(ts);
    if (!d) return "";
    return new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(d);
  }

  function formatDurationHMS(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function formatDurationJP(ms) {
    const totalMin = Math.max(0, Math.round(ms / 60000));
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h === 0) return `${m}分`;
    return `${h}時間${m}分`;
  }

  function formatMinutesJP(min) {
    const mTotal = Math.max(0, Math.round(Number(min) || 0));
    const h = Math.floor(mTotal / 60);
    const m = mTotal % 60;
    if (h === 0) return `${m}分`;
    return `${h}時間${m}分`;
  }

  function calcWageYen(workMs) {
    return Math.round((Math.max(0, Number(workMs) || 0) / 3600000) * HOURLY_WAGE_YEN);
  }

  function isOverdueLog(log, nowMs = Date.now()) {
    if (!log || (log.status !== "working" && log.status !== "paused")) return false;
    const startMs = toMillis(log.startAt);
    if (!startMs) return false;
    return nowMs - startMs >= OVERDUE_THRESHOLD_MS;
  }

  function updateDocumentTitle(unreadCount) {
    document.title = unreadCount > 0 ? `(${unreadCount}) ${BASE_PAGE_TITLE}` : BASE_PAGE_TITLE;
  }

  function formatYen(yen) {
    return new Intl.NumberFormat("ja-JP").format(Math.round(Number(yen) || 0)) + "円";
  }

  function computeElapsedWorkMs(log, nowMs = Date.now()) {
    if (!log) return 0;
    if (log.status === "done") return Math.max(0, Number(log.workMs) || 0);
    const startMs = toMillis(log.startAt);
    if (!startMs) return 0;
    const totalPause = Math.max(0, Number(log.totalPauseMs) || 0);
    if (log.status === "paused") {
      const pauseStart = toMillis(log.pauseStartAt) || nowMs;
      return Math.max(0, pauseStart - startMs - totalPause);
    }
    return Math.max(0, nowMs - startMs - totalPause);
  }

  function computeCurrentPauseMs(log, nowMs = Date.now()) {
    if (!log) return 0;
    const base = Math.max(0, Number(log.totalPauseMs) || 0);
    if (log.status === "paused") {
      const pauseStart = toMillis(log.pauseStartAt);
      if (pauseStart) return base + Math.max(0, nowMs - pauseStart);
    }
    return base;
  }

  function openModal(id) {
    const modal = els[id];
    if (modal) modal.classList.remove("hidden");
  }

  function closeModal(id) {
    const modal = els[id];
    if (modal) modal.classList.add("hidden");
  }

  function clearSubscriptions() {
    for (const unsub of state.unsubs) {
      try { unsub(); } catch {}
    }
    state.unsubs = [];
    if (state.roomMsgUnsub) {
      try { state.roomMsgUnsub(); } catch {}
      state.roomMsgUnsub = null;
    }
    if (state.timerTickId) {
      clearInterval(state.timerTickId);
      state.timerTickId = null;
    }
  }

  /* ---------- 認証・初期化 ---------- */

  function bootstrap() {
    cacheElements();
    bindEvents();

    els["sheet-month-input"].value = formatJstMonthKey();
    els["timer-date-label"].textContent = formatJstDateKey();

    const cfg = window.WORK_PORTAL_FIREBASE_CONFIG;
    const configured =
      typeof window.isWorkPortalFirebaseConfigured === "function"
        ? window.isWorkPortalFirebaseConfigured(cfg)
        : Boolean(cfg && cfg.apiKey && cfg.projectId && cfg.appId);

    if (!configured) {
      state.configured = false;
      els["setup-notice"].classList.remove("hidden");
      els["login-submit"].disabled = true;
      els["login-google-btn"].disabled = true;
      showScreen("auth");
      return;
    }

    if (!window.firebase || !window.firebase.initializeApp || !window.firebase.auth || !window.firebase.firestore) {
      showError(
        els["login-error"],
        "Firebase本体の読み込みに失敗しました。インターネット接続を確認して、ページを再読み込みしてください。"
      );
      els["login-submit"].disabled = true;
      els["login-google-btn"].disabled = true;
      showScreen("auth");
      return;
    }

    state.configured = true;
    try {
      state.app = window.firebase.apps && window.firebase.apps.length > 0
        ? window.firebase.app()
        : window.firebase.initializeApp(cfg);
      state.auth = window.firebase.auth();
      state.db = window.firebase.firestore();

      state.auth.onAuthStateChanged(async (user) => {
        clearSubscriptions();
        state.user = user || null;
        state.profile = null;
        state.rooms = [];
        state.messages = [];
        state.timeLogs = [];
        state.members = [];
        state.activeRoomId = null;

        if (!user) {
          updateDocumentTitle(0);
          showScreen("auth");
          return;
        }
        await loadUserProfileAndStart(user);
      });
    } catch (err) {
      console.error("Firebase init failed:", err);
      showError(els["login-error"], "Firebaseの初期化に失敗しました。firebase-config.js を確認してください。");
      showScreen("auth");
    }
  }

  async function loadUserProfileAndStart(user) {
    showScreen("boot");
    try {
      const snap = await state.db.collection("users").doc(user.uid).get();
      if (!snap.exists) {
        els["profile-error-text"].textContent =
          "このアカウントはまだメンバー登録（users コレクション）されていません。社長または管理者に登録を依頼してください。（UID: " + user.uid + "）";
        showScreen("profile-error");
        return;
      }
      const data = snap.data();
      if (!data.active || (data.role !== "owner" && data.role !== "staff")) {
        els["profile-error-text"].textContent =
          "このアカウントは現在利用停止中、または権限設定（role / active）が未完了です。社長にご確認ください。";
        showScreen("profile-error");
        return;
      }

      state.profile = {
        uid: user.uid,
        displayName: String(data.displayName || user.email || "メンバー").slice(0, 40),
        email: String(data.email || user.email || ""),
        role: data.role,
        active: Boolean(data.active)
      };

      setupHeaderAndNav();
      startRealtimeSubscriptions();
      switchTab(isOwner() ? "owner-home" : "timer");
      showScreen("app");
    } catch (err) {
      console.error("Profile fetch failed:", err);
      els["profile-error-text"].textContent =
        "メンバー情報の読み込みに失敗しました。Firestore の作成と firestore.rules の公開が完了しているか確認してください。";
      showScreen("profile-error");
    }
  }

  function setupHeaderAndNav() {
    els["header-user-name"].textContent = state.profile.displayName;
    els["header-user-role"].textContent = isOwner() ? "社長" : "社員";
    els["header-user-role"].classList.toggle("owner", isOwner());

    const ownerNavBtn = els["main-nav"].querySelector('[data-tab="owner-home"]');
    if (ownerNavBtn) {
      ownerNavBtn.classList.toggle("hidden", !isOwner());
    }

    els["sheet-title"].textContent = isOwner() ? "全員の勤務表" : "自分の勤務表";
    els["sheet-desc"].textContent = isOwner()
      ? "月別・メンバー別の勤務時間集計、修正依頼の承認、CSV書き出しができます。"
      : "自分の月別勤務時間を確認し、修正依頼やCSV書き出しができます。";
    els["sheet-staff-filter-wrap"].classList.toggle("hidden", !isOwner());
    els["th-staff-col"].classList.toggle("hidden", !isOwner());
    els["sheet-member-summary"].classList.toggle("hidden", !isOwner());
    els["room-staff-field"].classList.toggle("hidden", !isOwner());
    els["active-room-owner-controls"].classList.toggle("hidden", !isOwner());
  }

  function switchTab(tab) {
    if (tab === "owner-home" && !isOwner()) tab = "timer";
    state.activeTab = tab;

    for (const btn of els["main-nav"].querySelectorAll(".nav-btn")) {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    }
    els["view-owner-home"].classList.toggle("hidden", tab !== "owner-home");
    els["view-timer"].classList.toggle("hidden", tab !== "timer");
    els["view-chat"].classList.toggle("hidden", tab !== "chat");
    els["view-sheet"].classList.toggle("hidden", tab !== "sheet");

    if (tab === "sheet") renderSheet();
    if (tab === "chat") renderChatRooms();
    if (tab === "owner-home") renderOwnerHome();
  }

  /* ---------- リアルタイム購読 ---------- */

  function startRealtimeSubscriptions() {
    const uid = state.profile.uid;

    // 1. 勤務記録
    const logsQuery = isOwner()
      ? state.db.collection("timeLogs").orderBy("startAt", "desc")
      : state.db.collection("timeLogs").where("uid", "==", uid).orderBy("startAt", "desc");

    const unsubLogs = logsQuery.onSnapshot(
      (snap) => {
        state.timeLogs = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
        renderTimer();
        renderSheet();
        renderOwnerHome();
        updateNavBadges();
      },
      (err) => {
        console.error("timeLogs subscription error:", err);
        toast("勤務記録の読み込みに失敗しました。");
      }
    );
    state.unsubs.push(unsubLogs);

    // 2. 動画チャット部屋
    const roomsQuery = isOwner()
      ? state.db.collection("videoRooms").orderBy("lastMessageAt", "desc")
      : state.db.collection("videoRooms").where("staffUid", "==", uid).orderBy("lastMessageAt", "desc");

    const unsubRooms = roomsQuery.onSnapshot(
      (snap) => {
        state.rooms = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
        if (state.activeRoomId && !state.rooms.some((r) => r.id === state.activeRoomId)) {
          state.activeRoomId = null;
        }
        renderChatRooms();
        renderActiveRoomHeader();
        renderOwnerHome();
        updateNavBadges();
      },
      (err) => {
        console.error("videoRooms subscription error:", err);
        toast("動画チャットの読み込みに失敗しました。");
      }
    );
    state.unsubs.push(unsubRooms);

    // 3. 社長のみ：メンバー一覧
    if (isOwner()) {
      const unsubUsers = state.db.collection("users").onSnapshot(
        (snap) => {
          state.members = snap.docs
            .map((d) => Object.assign({ uid: d.id }, d.data()))
            .filter((m) => m.active);
          renderMemberSelectors();
        },
        (err) => {
          console.error("users subscription error:", err);
        }
      );
      state.unsubs.push(unsubUsers);
    }

    // タイマー表示更新（基準はサーバー保存時刻）
    state.timerTickId = setInterval(() => {
      const activeLog = getMyActiveLog();
      if (activeLog && activeLog.status === "working") {
        els["timer-display"].textContent = formatDurationHMS(computeElapsedWorkMs(activeLog));
        els["timer-pause-text"].textContent = formatDurationJP(computeCurrentPauseMs(activeLog));
      }
    }, 1000);
  }

  function updateNavBadges() {
    const unreadTotal = state.rooms.reduce((sum, r) => {
      const n = isOwner() ? Number(r.unreadByOwner) || 0 : Number(r.unreadByStaff) || 0;
      return sum + n;
    }, 0);

    if (unreadTotal > 0) {
      els["nav-chat-badge"].textContent = unreadTotal > 99 ? "99+" : String(unreadTotal);
      els["nav-chat-badge"].classList.remove("hidden");
    } else {
      els["nav-chat-badge"].classList.add("hidden");
    }
    updateDocumentTitle(unreadTotal);

    const pendingFixes = isOwner()
      ? state.timeLogs.filter((l) => l.fixRequest && l.fixRequest.status === "pending").length
      : 0;
    if (pendingFixes > 0) {
      els["nav-fix-badge"].textContent = String(pendingFixes);
      els["nav-fix-badge"].classList.remove("hidden");
    } else {
      els["nav-fix-badge"].classList.add("hidden");
    }
  }

  /* ---------- 社長ホーム ---------- */

  function renderOwnerHome() {
    if (!isOwner()) return;
    const workingLogs = state.timeLogs.filter((l) => l.status === "working" || l.status === "paused");
    const overdueLogs = workingLogs.filter((l) => isOverdueLog(l));
    const unreadRooms = state.rooms.filter((r) => (Number(r.unreadByOwner) || 0) > 0);
    const pendingFixes = state.timeLogs.filter((l) => l.fixRequest && l.fixRequest.status === "pending");

    if (overdueLogs.length > 0) {
      const names = overdueLogs.map((l) => l.staffName || "メンバー").join("・");
      els["home-overdue-text"].textContent =
        `${names} の計測が10時間以上続いています。終了ボタンの押し忘れがないか確認してください。`;
      els["home-overdue-alert"].classList.remove("hidden");
    } else {
      els["home-overdue-alert"].classList.add("hidden");
    }

    els["kpi-working-count"].textContent = String(workingLogs.length);
    els["kpi-unread-count"].textContent = String(
      unreadRooms.reduce((sum, r) => sum + (Number(r.unreadByOwner) || 0), 0)
    );
    els["kpi-fix-count"].textContent = String(pendingFixes.length);

    // 稼働中リスト
    const workingWrap = els["home-working-list"];
    workingWrap.replaceChildren();
    if (workingLogs.length === 0) {
      workingWrap.appendChild(el("p", "empty-inline", "いま稼働中のメンバーはいません。"));
    } else {
      for (const log of workingLogs) {
        const row = el("div", "list-item");
        const main = el("div", "list-item-main");
        main.appendChild(el("p", "list-item-title", log.staffName || "メンバー"));
        main.appendChild(
          el(
            "p",
            "list-item-sub",
            `開始 ${formatTimeHM(log.startAt)} / 経過 ${formatDurationJP(computeElapsedWorkMs(log))}`
          )
        );
        row.appendChild(main);
        if (isOverdueLog(log)) {
          row.appendChild(el("span", "status-pill status-open", "押し忘れ注意"));
        }
        row.appendChild(
          el("span", `status-pill status-${log.status}`, TIMER_STATUS_LABEL[log.status] || log.status)
        );
        workingWrap.appendChild(row);
      }
    }

    // 未読動画チャット
    const unreadWrap = els["home-unread-list"];
    unreadWrap.replaceChildren();
    if (unreadRooms.length === 0) {
      unreadWrap.appendChild(el("p", "empty-inline", "未読の動画チャットはありません。"));
    } else {
      for (const room of unreadRooms.slice(0, 6)) {
        const row = el("div", "list-item");
        const main = el("div", "list-item-main");
        main.appendChild(el("p", "list-item-title", room.title || "動画チャット"));
        main.appendChild(
          el(
            "p",
            "list-item-sub",
            `${room.staffName || "社員"}：${room.lastMessageText || "新しいメッセージ"}`
          )
        );
        const openBtn = el("button", "btn btn-secondary btn-sm", `開く (${room.unreadByOwner})`);
        openBtn.type = "button";
        openBtn.addEventListener("click", () => {
          switchTab("chat");
          selectRoom(room.id);
        });
        row.appendChild(main);
        row.appendChild(openBtn);
        unreadWrap.appendChild(row);
      }
    }

    // 修正依頼リスト
    const fixWrap = els["home-fix-list"];
    fixWrap.replaceChildren();
    if (pendingFixes.length === 0) {
      fixWrap.appendChild(el("p", "empty-inline", "承認待ちの時間修正依頼はありません。"));
    } else {
      for (const log of pendingFixes.slice(0, 6)) {
        const row = el("div", "list-item");
        const main = el("div", "list-item-main");
        main.appendChild(
          el(
            "p",
            "list-item-title",
            `${log.staffName}（${log.dateKey}）：${formatDurationJP(log.workMs)} → ${formatMinutesJP(log.fixRequest.requestedWorkMinutes)}`
          )
        );
        main.appendChild(el("p", "list-item-sub", `理由：${log.fixRequest.reason || "なし"}`));
        const goBtn = el("button", "btn btn-primary btn-sm", "確認する");
        goBtn.type = "button";
        goBtn.addEventListener("click", () => switchTab("sheet"));
        row.appendChild(main);
        row.appendChild(goBtn);
        fixWrap.appendChild(row);
      }
    }
  }

  /* ---------- 勤務タイマー ---------- */

  function getMyLogs() {
    if (!state.profile) return [];
    return state.timeLogs.filter((l) => l.uid === state.profile.uid);
  }

  function getMyActiveLog() {
    return getMyLogs().find((l) => l.status === "working" || l.status === "paused") || null;
  }

  function renderTimer() {
    const active = getMyActiveLog();
    els["timer-date-label"].textContent = formatJstDateKey();
    els["timer-overdue-alert"].classList.toggle("hidden", !isOverdueLog(active));

    const statusKey = active ? active.status : "idle";
    els["timer-status-badge"].className = `status-pill status-${statusKey}`;
    els["timer-status-badge"].textContent = TIMER_STATUS_LABEL[statusKey] || "待機中";

    if (!active) {
      els["timer-display"].textContent = "00:00:00";
      els["timer-start-text"].textContent = "--:--";
      els["timer-pause-text"].textContent = "0分";
      els["btn-timer-start"].classList.remove("hidden");
      els["btn-timer-pause"].classList.add("hidden");
      els["btn-timer-resume"].classList.add("hidden");
      els["btn-timer-stop"].classList.add("hidden");
    } else {
      els["timer-display"].textContent = formatDurationHMS(computeElapsedWorkMs(active));
      els["timer-start-text"].textContent = formatTimeHM(active.startAt);
      els["timer-pause-text"].textContent = formatDurationJP(computeCurrentPauseMs(active));
      if (document.activeElement !== els["timer-memo-input"] && active.memo !== undefined) {
        els["timer-memo-input"].value = active.memo || "";
      }
      els["btn-timer-start"].classList.add("hidden");
      els["btn-timer-pause"].classList.toggle("hidden", active.status !== "working");
      els["btn-timer-resume"].classList.toggle("hidden", active.status !== "paused");
      els["btn-timer-stop"].classList.remove("hidden");
    }

    const recentWrap = els["timer-recent-list"];
    recentWrap.replaceChildren();
    const recent = getMyLogs().slice(0, 6);
    if (recent.length === 0) {
      recentWrap.appendChild(el("p", "empty-inline", "まだ勤務記録がありません。"));
      return;
    }
    for (const log of recent) {
      const row = el("div", "list-item");
      const main = el("div", "list-item-main");
      const timeRange = log.endAt
        ? `${formatTimeHM(log.startAt)} 〜 ${formatTimeHM(log.endAt)}`
        : `${formatTimeHM(log.startAt)} 〜`;
      main.appendChild(el("p", "list-item-title", `${log.dateKey}（${timeRange}）`));
      main.appendChild(
        el(
          "p",
          "list-item-sub",
          `勤務 ${formatDurationJP(computeElapsedWorkMs(log))}${log.memo ? ` / ${log.memo}` : ""}`
        )
      );
      row.appendChild(main);
      row.appendChild(
        el("span", `status-pill status-${log.status}`, TIMER_STATUS_LABEL[log.status] || log.status)
      );
      recentWrap.appendChild(row);
    }
  }

  async function handleTimerStart() {
    showError(els["timer-error"], "");
    if (getMyActiveLog()) return;
    const memo = els["timer-memo-input"].value.trim().slice(0, 500);
    try {
      els["btn-timer-start"].disabled = true;
      await state.db.collection("timeLogs").add({
        uid: state.profile.uid,
        staffName: state.profile.displayName.slice(0, 40),
        dateKey: formatJstDateKey(),
        status: "working",
        startAt: serverTimestamp(),
        pauseStartAt: null,
        endAt: null,
        totalPauseMs: 0,
        workMs: 0,
        memo,
        fixRequest: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      toast("勤務を開始しました。");
    } catch (err) {
      console.error("timer start error:", err);
      showError(els["timer-error"], "勤務開始の保存に失敗しました。通信環境と権限を確認してください。");
    } finally {
      els["btn-timer-start"].disabled = false;
    }
  }

  async function handleTimerPause() {
    showError(els["timer-error"], "");
    const active = getMyActiveLog();
    if (!active || active.status !== "working") return;
    const memo = els["timer-memo-input"].value.trim().slice(0, 500);
    try {
      els["btn-timer-pause"].disabled = true;
      await state.db.collection("timeLogs").doc(active.id).update({
        status: "paused",
        pauseStartAt: serverTimestamp(),
        memo,
        updatedAt: serverTimestamp()
      });
      toast("休憩に入りました。");
    } catch (err) {
      console.error("timer pause error:", err);
      showError(els["timer-error"], "休憩の保存に失敗しました。");
    } finally {
      els["btn-timer-pause"].disabled = false;
    }
  }

  async function handleTimerResume() {
    showError(els["timer-error"], "");
    const active = getMyActiveLog();
    if (!active || active.status !== "paused") return;
    const memo = els["timer-memo-input"].value.trim().slice(0, 500);
    const pauseStartMs = toMillis(active.pauseStartAt) || Date.now();
    const addPauseMs = Math.max(0, Date.now() - pauseStartMs);
    const newTotalPauseMs = Math.max(0, Math.round((Number(active.totalPauseMs) || 0) + addPauseMs));
    try {
      els["btn-timer-resume"].disabled = true;
      await state.db.collection("timeLogs").doc(active.id).update({
        status: "working",
        pauseStartAt: null,
        totalPauseMs: newTotalPauseMs,
        memo,
        updatedAt: serverTimestamp()
      });
      toast("勤務を再開しました。");
    } catch (err) {
      console.error("timer resume error:", err);
      showError(els["timer-error"], "再開の保存に失敗しました。");
    } finally {
      els["btn-timer-resume"].disabled = false;
    }
  }

  async function handleTimerStop() {
    showError(els["timer-error"], "");
    const active = getMyActiveLog();
    if (!active) return;
    const nowMs = Date.now();
    const startMs = toMillis(active.startAt) || nowMs;
    let totalPauseMs = Math.max(0, Number(active.totalPauseMs) || 0);
    if (active.status === "paused") {
      const pauseStartMs = toMillis(active.pauseStartAt) || nowMs;
      totalPauseMs += Math.max(0, nowMs - pauseStartMs);
    }
    const workMs = Math.max(0, Math.round(nowMs - startMs - totalPauseMs));
    const memo = els["timer-memo-input"].value.trim().slice(0, 500);
    try {
      els["btn-timer-stop"].disabled = true;
      await state.db.collection("timeLogs").doc(active.id).update({
        status: "done",
        pauseStartAt: null,
        endAt: serverTimestamp(),
        totalPauseMs: Math.round(totalPauseMs),
        workMs,
        memo,
        updatedAt: serverTimestamp()
      });
      els["timer-memo-input"].value = "";
      toast(`勤務を終了しました（${formatDurationJP(workMs)}）`);
    } catch (err) {
      console.error("timer stop error:", err);
      showError(els["timer-error"], "勤務終了の保存に失敗しました。");
    } finally {
      els["btn-timer-stop"].disabled = false;
    }
  }

  /* ---------- 動画チャット ---------- */

  function renderMemberSelectors() {
    const staffMembers = state.members.filter((m) => m.role === "staff");

    const staffSelect = els["room-staff-select"];
    const prevStaff = staffSelect.value;
    staffSelect.replaceChildren();
    if (staffMembers.length === 0) {
      const opt = el("option", "", "社員アカウントが未登録です");
      opt.value = "";
      staffSelect.appendChild(opt);
    } else {
      for (const m of staffMembers) {
        const opt = el("option", "", m.displayName || m.email || m.uid);
        opt.value = m.uid;
        staffSelect.appendChild(opt);
      }
      if (prevStaff && staffMembers.some((m) => m.uid === prevStaff)) {
        staffSelect.value = prevStaff;
      }
    }

    const sheetSelect = els["sheet-staff-filter"];
    const prevFilter = sheetSelect.value || "all";
    sheetSelect.replaceChildren();
    const allOpt = el("option", "", "全員");
    allOpt.value = "all";
    sheetSelect.appendChild(allOpt);
    for (const m of state.members) {
      const opt = el("option", "", `${m.displayName || m.email}${m.role === "owner" ? "（社長）" : ""}`);
      opt.value = m.uid;
      sheetSelect.appendChild(opt);
    }
    sheetSelect.value = state.members.some((m) => m.uid === prevFilter) ? prevFilter : "all";
  }

  function getFilteredRooms() {
    const kw = state.roomSearch.trim().toLowerCase();
    return state.rooms
      .filter((r) => {
        if (state.roomFilter === "active" && r.status === "done") return false;
        if (state.roomFilter === "done" && r.status !== "done") return false;
        if (kw) {
          const hay = `${r.title || ""} ${r.staffName || ""} ${r.lastMessageText || ""}`.toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const oa = ROOM_STATUS_ORDER[a.status] ?? 1;
        const ob = ROOM_STATUS_ORDER[b.status] ?? 1;
        if (oa !== ob) return oa - ob;
        return toMillis(b.lastMessageAt) - toMillis(a.lastMessageAt);
      });
  }

  function renderChatRooms() {
    const wrap = els["chat-room-list"];
    wrap.replaceChildren();
    const filtered = getFilteredRooms();

    if (filtered.length === 0) {
      wrap.appendChild(el("p", "empty-inline", "該当する動画チャットがありません。"));
      return;
    }

    for (const room of filtered) {
      const unread = isOwner() ? Number(room.unreadByOwner) || 0 : Number(room.unreadByStaff) || 0;
      const card = el("button", `room-card${room.id === state.activeRoomId ? " active" : ""}`);
      card.type = "button";

      const top = el("div", "room-card-top");
      top.appendChild(el("span", "room-card-title", room.title || "無題の動画"));
      if (unread > 0) {
        top.appendChild(el("span", "nav-badge", unread > 99 ? "99+" : String(unread)));
      } else {
        top.appendChild(
          el("span", `status-pill status-${room.status || "open"}`, ROOM_STATUS_LABEL[room.status] || "未対応")
        );
      }

      const preview = el("div", "room-card-preview", room.lastMessageText || "まだメッセージはありません");
      const foot = el("div", "room-card-foot");
      foot.appendChild(el("span", "", isOwner() ? `担当：${room.staffName || "社員"}` : "社長とのチャット"));
      foot.appendChild(el("span", "", formatDateTimeShort(room.lastMessageAt)));

      card.appendChild(top);
      card.appendChild(preview);
      card.appendChild(foot);
      card.addEventListener("click", () => selectRoom(room.id));
      wrap.appendChild(card);
    }
  }

  function renderActiveRoomHeader() {
    const room = state.rooms.find((r) => r.id === state.activeRoomId) || null;
    els["chat-workspace"].classList.toggle("room-selected", Boolean(room));
    els["chat-empty-state"].classList.toggle("hidden", Boolean(room));
    els["chat-active-panel"].classList.toggle("hidden", !room);
    if (!room) return;

    els["active-room-title"].textContent = room.title || "無題の動画";
    els["active-room-status-pill"].className = `status-pill status-${room.status || "open"}`;
    els["active-room-status-pill"].textContent = ROOM_STATUS_LABEL[room.status] || "未対応";
    els["active-room-staff"].textContent = isOwner()
      ? `担当社員：${room.staffName || "社員"}`
      : "相手：社長";

    const safeUrl = sanitizeUrl(room.videoUrl);
    if (safeUrl) {
      els["active-room-url"].href = safeUrl;
      els["active-room-url"].classList.remove("hidden");
    } else {
      els["active-room-url"].removeAttribute("href");
      els["active-room-url"].classList.add("hidden");
    }

    if (isOwner()) {
      els["active-room-status-select"].value = room.status || "open";
    }
  }

  async function selectRoom(roomId) {
    state.activeRoomId = roomId;
    renderChatRooms();
    renderActiveRoomHeader();

    if (state.roomMsgUnsub) {
      try { state.roomMsgUnsub(); } catch {}
      state.roomMsgUnsub = null;
    }

    state.roomMsgUnsub = state.db
      .collection("videoRooms")
      .doc(roomId)
      .collection("messages")
      .orderBy("createdAt", "asc")
      .onSnapshot(
        (snap) => {
          state.messages = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
          renderMessages();
        },
        (err) => {
          console.error("messages subscription error:", err);
          toast("メッセージの読み込みに失敗しました。");
        }
      );

    const room = state.rooms.find((r) => r.id === roomId);
    if (room) {
      const myUnread = isOwner() ? Number(room.unreadByOwner) || 0 : Number(room.unreadByStaff) || 0;
      if (myUnread > 0) {
        try {
          const patch = isOwner()
            ? { unreadByOwner: 0, updatedAt: serverTimestamp() }
            : { unreadByStaff: 0, updatedAt: serverTimestamp() };
          await state.db.collection("videoRooms").doc(roomId).update(patch);
        } catch (err) {
          console.error("unread reset failed:", err);
        }
      }
    }
  }

  function renderMessages() {
    const wrap = els["chat-messages"];
    wrap.replaceChildren();
    if (state.messages.length === 0) {
      wrap.appendChild(el("p", "empty-inline", "まだメッセージがありません。下の欄から送ってみましょう。"));
      return;
    }

    for (const msg of state.messages) {
      const mine = msg.senderUid === state.profile.uid;
      const row = el("div", `msg-row ${mine ? "mine" : "theirs"}`);

      const meta = el("div", "msg-meta");
      meta.appendChild(el("strong", "", msg.senderName || "メンバー"));
      meta.appendChild(el("span", "", formatDateTimeShort(msg.createdAt)));
      meta.appendChild(
        el("span", `status-pill status-${msg.status || "unread"}`, MSG_STATUS_LABEL[msg.status] || "未読")
      );
      row.appendChild(meta);

      const bubble = el("div", "msg-bubble");
      if (msg.timestampText) {
        bubble.appendChild(el("div", "ts-chip", `再生位置 ${msg.timestampText}`));
      }
      bubble.appendChild(el("div", "", msg.body || ""));
      row.appendChild(bubble);

      if (isOwner() && state.activeRoomId) {
        const actions = el("div", "msg-actions");
        for (const st of ["unread", "in_progress", "done"]) {
          const btn = el(
            "button",
            `msg-status-btn${msg.status === st ? " active" : ""}`,
            MSG_STATUS_LABEL[st]
          );
          btn.type = "button";
          btn.addEventListener("click", () => updateMessageStatus(state.activeRoomId, msg.id, st));
          actions.appendChild(btn);
        }
        row.appendChild(actions);
      }

      wrap.appendChild(row);
    }
    wrap.scrollTop = wrap.scrollHeight;
  }

  async function updateMessageStatus(roomId, msgId, newStatus) {
    try {
      await state.db
        .collection("videoRooms")
        .doc(roomId)
        .collection("messages")
        .doc(msgId)
        .update({
          status: newStatus,
          updatedAt: serverTimestamp()
        });
    } catch (err) {
      console.error("message status update failed:", err);
      toast("状態の更新に失敗しました。");
    }
  }

  async function handleRoomStatusChange() {
    if (!isOwner() || !state.activeRoomId) return;
    const newStatus = els["active-room-status-select"].value;
    try {
      await state.db.collection("videoRooms").doc(state.activeRoomId).update({
        status: newStatus,
        updatedAt: serverTimestamp()
      });
      toast("動画チャットの状態を更新しました。");
    } catch (err) {
      console.error("room status update failed:", err);
      toast("状態の更新に失敗しました。");
    }
  }

  async function handleCreateRoom(event) {
    event.preventDefault();
    showError(els["room-create-error"], "");

    const title = els["room-title-input"].value.trim();
    const rawUrl = els["room-url-input"].value.trim();
    const videoUrl = sanitizeUrl(rawUrl);
    const firstTs = els["room-first-ts-input"].value.trim().slice(0, 20);
    const firstBody = els["room-first-body-input"].value.trim().slice(0, 2000);

    if (!title) {
      showError(els["room-create-error"], "動画タイトルを入力してください。");
      return;
    }
    if (rawUrl && !videoUrl) {
      showError(els["room-create-error"], "動画URLは https:// または http:// で始めてください。");
      return;
    }

    let staffUid = state.profile.uid;
    let staffName = state.profile.displayName.slice(0, 40);
    if (isOwner()) {
      const selectedUid = els["room-staff-select"].value;
      const member = state.members.find((m) => m.uid === selectedUid && m.role === "staff");
      if (!member) {
        showError(els["room-create-error"], "やり取りする社員を選択してください。");
        return;
      }
      staffUid = member.uid;
      staffName = String(member.displayName || member.email || "社員").slice(0, 40);
    }

    try {
      els["room-create-submit"].disabled = true;
      const lastText = firstBody ? firstBody.slice(0, 120) : "動画チャットを作成しました";
      const roomRef = await state.db.collection("videoRooms").add({
        title: title.slice(0, 120),
        videoUrl,
        status: "open",
        createdByUid: state.profile.uid,
        createdByName: state.profile.displayName.slice(0, 40),
        staffUid,
        staffName,
        unreadByOwner: !isOwner() && firstBody ? 1 : 0,
        unreadByStaff: isOwner() && firstBody ? 1 : 0,
        lastMessageText: lastText,
        lastMessageAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      if (firstBody) {
        await roomRef.collection("messages").add({
          senderUid: state.profile.uid,
          senderName: state.profile.displayName.slice(0, 40),
          senderRole: state.profile.role,
          timestampText: firstTs,
          body: firstBody,
          status: "unread",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }

      els["room-create-form"].reset();
      closeModal("room-modal");
      switchTab("chat");
      selectRoom(roomRef.id);
      toast("動画チャットを作成しました。");
    } catch (err) {
      console.error("create room error:", err);
      showError(els["room-create-error"], "作成に失敗しました。権限設定やネット接続を確認してください。");
    } finally {
      els["room-create-submit"].disabled = false;
    }
  }

  async function handleSendMessage(event) {
    event.preventDefault();
    showError(els["chat-send-error"], "");
    if (!state.activeRoomId) return;

    const tsText = els["chat-timestamp-input"].value.trim().slice(0, 20);
    const body = els["chat-body-input"].value.trim();
    if (!body) {
      showError(els["chat-send-error"], "メッセージを入力してください。");
      return;
    }
    if (body.length > 2000) {
      showError(els["chat-send-error"], "メッセージは2000文字以内で入力してください。");
      return;
    }

    const room = state.rooms.find((r) => r.id === state.activeRoomId);
    try {
      els["chat-send-btn"].disabled = true;
      await state.db
        .collection("videoRooms")
        .doc(state.activeRoomId)
        .collection("messages")
        .add({
          senderUid: state.profile.uid,
          senderName: state.profile.displayName.slice(0, 40),
          senderRole: state.profile.role,
          timestampText: tsText,
          body,
          status: "unread",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });

      const preview = tsText ? `[${tsText}] ${body}` : body;
      const roomPatch = {
        lastMessageText: preview.slice(0, 120),
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      if (isOwner()) {
        roomPatch.unreadByStaff = increment(1);
      } else {
        roomPatch.unreadByOwner = increment(1);
      }
      if (room) {
        await state.db.collection("videoRooms").doc(state.activeRoomId).update(roomPatch);
      }

      els["chat-timestamp-input"].value = "";
      els["chat-body-input"].value = "";
    } catch (err) {
      console.error("send message error:", err);
      showError(els["chat-send-error"], "送信に失敗しました。通信環境を確認してください。");
    } finally {
      els["chat-send-btn"].disabled = false;
    }
  }

  /* ---------- 勤務表・修正申請・CSV書き出し ---------- */

  function getFilteredSheetLogs() {
    const monthKey = els["sheet-month-input"].value || formatJstMonthKey();
    const staffFilter = isOwner() ? els["sheet-staff-filter"].value || "all" : state.profile.uid;
    return state.timeLogs.filter((log) => {
      if (!String(log.dateKey || "").startsWith(monthKey)) return false;
      if (staffFilter !== "all" && log.uid !== staffFilter) return false;
      return true;
    });
  }

  function renderSheet() {
    const logs = getFilteredSheetLogs();
    const totalWorkMs = logs.reduce((sum, l) => sum + computeElapsedWorkMs(l), 0);
    const totalWageYen = calcWageYen(totalWorkMs);
    const pendingFixes = logs.filter((l) => l.fixRequest && l.fixRequest.status === "pending").length;

    els["sheet-total-time"].textContent = formatDurationJP(totalWorkMs);
    els["sheet-total-wage"].textContent = formatYen(totalWageYen);
    els["sheet-total-count"].textContent = `${logs.length}件`;
    els["sheet-pending-fix"].textContent = `${pendingFixes}件`;

    if (isOwner()) {
      const byMember = new Map();
      for (const log of logs) {
        const key = log.staffName || log.uid;
        byMember.set(key, (byMember.get(key) || 0) + computeElapsedWorkMs(log));
      }
      const wrap = els["sheet-member-summary"];
      wrap.replaceChildren();
      for (const [name, ms] of byMember.entries()) {
        wrap.appendChild(el("span", "member-chip", `${name}：${formatDurationJP(ms)}（${formatYen(calcWageYen(ms))}）`));
      }
    }

    const tbody = els["sheet-table-body"];
    tbody.replaceChildren();
    els["sheet-empty-text"].classList.toggle("hidden", logs.length > 0);

    for (const log of logs) {
      const tr = el("tr");
      tr.appendChild(el("td", "", log.dateKey || ""));
      if (isOwner()) {
        tr.appendChild(el("td", "", log.staffName || ""));
      }
      tr.appendChild(el("td", "", formatTimeHM(log.startAt)));
      tr.appendChild(el("td", "", log.endAt ? formatTimeHM(log.endAt) : "-"));
      tr.appendChild(el("td", "", formatDurationJP(computeCurrentPauseMs(log))));
      const rowWorkMs = computeElapsedWorkMs(log);
      tr.appendChild(el("td", "", formatDurationJP(rowWorkMs)));
      tr.appendChild(el("td", "wage-cell", formatYen(calcWageYen(rowWorkMs))));

      const memoTd = el("td", "memo-cell");
      memoTd.appendChild(
        el("span", `status-pill status-${log.status}`, TIMER_STATUS_LABEL[log.status] || log.status)
      );
      if (isOverdueLog(log)) {
        memoTd.appendChild(el("div", "small-text", "※ 10時間超（押し忘れ注意）"));
      }
      if (log.memo) {
        memoTd.appendChild(el("div", "small-text", log.memo));
      }
      if (log.fixRequest) {
        const fixInfo = el(
          "div",
          "small-text",
          `修正依頼：${formatMinutesJP(log.fixRequest.requestedWorkMinutes)}（${FIX_STATUS_LABEL[log.fixRequest.status] || log.fixRequest.status}）${log.fixRequest.reason ? ` / ${log.fixRequest.reason}` : ""}`
        );
        memoTd.appendChild(fixInfo);
      }
      tr.appendChild(memoTd);

      const actionTd = el("td");
      if (log.status === "done") {
        if (isOwner() && log.fixRequest && log.fixRequest.status === "pending") {
          const approveBtn = el("button", "btn btn-success btn-sm", "承認");
          approveBtn.type = "button";
          approveBtn.addEventListener("click", () => resolveFixRequest(log, true));
          const rejectBtn = el("button", "btn btn-secondary btn-sm", "却下");
          rejectBtn.type = "button";
          rejectBtn.addEventListener("click", () => resolveFixRequest(log, false));
          const rowBtns = el("div", "btn-row");
          rowBtns.appendChild(approveBtn);
          rowBtns.appendChild(rejectBtn);
          actionTd.appendChild(rowBtns);
        } else if (log.uid === state.profile.uid && (!log.fixRequest || log.fixRequest.status !== "pending")) {
          const reqBtn = el("button", "btn btn-secondary btn-sm", "修正依頼");
          reqBtn.type = "button";
          reqBtn.addEventListener("click", () => openFixModal(log));
          actionTd.appendChild(reqBtn);
        } else {
          actionTd.textContent = "-";
        }
      } else {
        actionTd.textContent = "計測中";
      }
      tr.appendChild(actionTd);
      tbody.appendChild(tr);
    }
  }

  function openFixModal(log) {
    showError(els["fix-request-error"], "");
    els["fix-log-id"].value = log.id;
    els["fix-log-summary"].textContent =
      `${log.dateKey}（${formatTimeHM(log.startAt)} 〜 ${formatTimeHM(log.endAt)}）現在の記録：${formatDurationJP(log.workMs)}`;
    els["fix-minutes-input"].value = String(Math.round((Number(log.workMs) || 0) / 60000));
    els["fix-reason-input"].value = "";
    openModal("fix-modal");
  }

  async function handleSubmitFixRequest(event) {
    event.preventDefault();
    showError(els["fix-request-error"], "");
    const logId = els["fix-log-id"].value;
    const minutes = Number(els["fix-minutes-input"].value);
    const reason = els["fix-reason-input"].value.trim().slice(0, 300);

    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) {
      showError(els["fix-request-error"], "勤務時間は 0〜1440 分の範囲で入力してください。");
      return;
    }
    if (!reason) {
      showError(els["fix-request-error"], "修正の理由を入力してください。");
      return;
    }

    try {
      els["fix-request-submit"].disabled = true;
      await state.db.collection("timeLogs").doc(logId).update({
        fixRequest: {
          requestedWorkMinutes: Math.round(minutes),
          reason,
          status: "pending",
          requestedAt: serverTimestamp(),
          resolvedAt: null,
          resolvedBy: null
        },
        updatedAt: serverTimestamp()
      });
      closeModal("fix-modal");
      toast("修正依頼を送信しました。");
    } catch (err) {
      console.error("fix request error:", err);
      showError(els["fix-request-error"], "送信に失敗しました。");
    } finally {
      els["fix-request-submit"].disabled = false;
    }
  }

  async function resolveFixRequest(log, approve) {
    if (!isOwner() || !log.fixRequest) return;
    const nextWorkMs = approve
      ? Math.max(0, Math.round((Number(log.fixRequest.requestedWorkMinutes) || 0) * 60000))
      : Math.max(0, Math.round(Number(log.workMs) || 0));

    try {
      await state.db.collection("timeLogs").doc(log.id).update({
        workMs: nextWorkMs,
        fixRequest: {
          requestedWorkMinutes: log.fixRequest.requestedWorkMinutes,
          reason: log.fixRequest.reason,
          requestedAt: log.fixRequest.requestedAt,
          status: approve ? "approved" : "rejected",
          resolvedAt: serverTimestamp(),
          resolvedBy: state.profile.uid
        },
        updatedAt: serverTimestamp()
      });
      toast(approve ? "修正依頼を承認しました。" : "修正依頼を却下しました。");
    } catch (err) {
      console.error("resolve fix failed:", err);
      toast("処理に失敗しました。");
    }
  }

  function handleExportCsv() {
    const logs = getFilteredSheetLogs();
    const monthKey = els["sheet-month-input"].value || formatJstMonthKey();
    const headers = ["日付", "メンバー", "開始時刻", "終了時刻", "休憩(分)", "勤務(分)", "勤務時間", "時給(円)", "金額(円)", "状態", "メモ", "修正依頼"];
    const rows = [headers.map(csvCell).join(",")];

    for (const log of logs) {
      const pauseMin = Math.round(computeCurrentPauseMs(log) / 60000);
      const workMs = computeElapsedWorkMs(log);
      const workMin = Math.round(workMs / 60000);
      const wageYen = calcWageYen(workMs);
      const fixText = log.fixRequest
        ? `${FIX_STATUS_LABEL[log.fixRequest.status] || log.fixRequest.status} (${log.fixRequest.requestedWorkMinutes}分: ${log.fixRequest.reason || ""})`
        : "";
      rows.push(
        [
          log.dateKey || "",
          log.staffName || "",
          formatTimeHM(log.startAt),
          log.endAt ? formatTimeHM(log.endAt) : "",
          pauseMin,
          workMin,
          formatDurationJP(workMs),
          HOURLY_WAGE_YEN,
          wageYen,
          TIMER_STATUS_LABEL[log.status] || log.status,
          log.memo || "",
          fixText
        ].map(csvCell).join(",")
      );
    }

    const bom = "\uFEFF";
    const blob = new Blob([bom + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `勤務表_${monthKey}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("CSVを書き出しました。");
  }

  /* ---------- イベント登録 ---------- */

  function bindEvents() {
    els["login-form"].addEventListener("submit", async (e) => {
      e.preventDefault();
      showError(els["login-error"], "");
      if (!state.configured || !state.auth) return;

      const email = els["login-email"].value.trim();
      const password = els["login-password"].value;
      if (!email || !password) {
        showError(els["login-error"], "メールアドレスとパスワードを入力してください。");
        return;
      }

      try {
        els["login-submit"].disabled = true;
        await state.auth.signInWithEmailAndPassword(email, password);
        els["login-password"].value = "";
      } catch (err) {
        console.error("login failed:", err);
        const code = err && err.code ? String(err.code) : "";
        let msg = "ログインに失敗しました。";
        if (code === "auth/operation-not-allowed") {
          msg = "Firebaseの「メール／パスワード」ログインがまだ有効になっていません。Authentication → ログイン方法で有効にしてください。";
        } else if (code === "auth/invalid-email") {
          msg = "メールアドレスの形式が正しくありません。";
        } else if (code === "auth/too-many-requests") {
          msg = "ログイン失敗が続いたため一時的にロックされています。少し待ってからお試しください。";
        } else if (code === "auth/network-request-failed") {
          msg = "通信に失敗しました。ネット接続を確認するか、ブラウザの拡張機能・セキュリティ設定をご確認ください。";
        } else if (code === "auth/user-disabled") {
          msg = "このアカウントはFirebase側で無効になっています。";
        } else if (
          code === "auth/invalid-credential" ||
          code === "auth/wrong-password" ||
          code === "auth/user-not-found"
        ) {
          msg = "メールアドレスまたはパスワードが一致しません。Firebase（work-22407）の Authentication → Users に登録されているか確認してください。";
        } else if (code) {
          msg = `ログインに失敗しました（${code}）。`;
        }
        showError(els["login-error"], msg);
      } finally {
        els["login-submit"].disabled = false;
      }
    });

    els["login-google-btn"].addEventListener("click", async () => {
      showError(els["login-error"], "");
      if (!state.configured || !state.auth) return;

      if (window.location.protocol === "file:") {
        showError(
          els["login-error"],
          "Googleログインは Chrome へドラッグした状態（file://）では使えません。GitHub Pages（https://）またはローカルサーバーから開いてお試しください。"
        );
        return;
      }

      try {
        els["login-google-btn"].disabled = true;
        els["login-submit"].disabled = true;
        const provider = new window.firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        await state.auth.signInWithPopup(provider);
      } catch (err) {
        console.error("google login failed:", err);
        const code = err && err.code ? String(err.code) : "";
        let msg = "Googleログインに失敗しました。";
        if (code === "auth/popup-closed-by-user") {
          msg = "Googleログイン画面が閉じられました。もう一度お試しください。";
        } else if (code === "auth/popup-blocked") {
          msg = "ポップアップがブロックされました。ブラウザの設定で許可してください。";
        } else if (code === "auth/unauthorized-domain") {
          msg = "このドメインは許可されていません。Firebase の Authentication → 設定 → 承認済みドメイン に追加してください。";
        } else if (code === "auth/operation-not-allowed") {
          msg = "Firebase の「Google」ログインが有効になっていません。";
        } else if (code === "auth/operation-not-supported-in-this-environment") {
          msg = "この開き方（file://）では Googleログインが使えません。GitHub Pages（https://）等から開いてください。";
        } else if (code) {
          msg = `Googleログインに失敗しました（${code}）。`;
        }
        showError(els["login-error"], msg);
      } finally {
        els["login-google-btn"].disabled = false;
        els["login-submit"].disabled = false;
      }
    });

    const doLogout = async () => {
      if (state.auth) {
        await state.auth.signOut();
      }
    };
    els["logout-btn"].addEventListener("click", doLogout);
    els["profile-logout-btn"].addEventListener("click", doLogout);
    els["profile-retry-btn"].addEventListener("click", () => {
      if (state.user) loadUserProfileAndStart(state.user);
    });

    els["main-nav"].addEventListener("click", (e) => {
      const btn = e.target.closest(".nav-btn");
      if (btn && btn.dataset.tab) switchTab(btn.dataset.tab);
    });
    document.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.goto));
    });

    els["btn-timer-start"].addEventListener("click", handleTimerStart);
    els["btn-timer-pause"].addEventListener("click", handleTimerPause);
    els["btn-timer-resume"].addEventListener("click", handleTimerResume);
    els["btn-timer-stop"].addEventListener("click", handleTimerStop);

    const openNewRoom = () => {
      showError(els["room-create-error"], "");
      if (isOwner()) renderMemberSelectors();
      openModal("room-modal");
    };
    els["home-new-room-btn"].addEventListener("click", openNewRoom);
    els["chat-new-room-btn"].addEventListener("click", openNewRoom);
    els["room-create-form"].addEventListener("submit", handleCreateRoom);
    els["chat-send-form"].addEventListener("submit", handleSendMessage);
    els["active-room-status-select"].addEventListener("change", handleRoomStatusChange);
    els["chat-back-btn"].addEventListener("click", () => {
      state.activeRoomId = null;
      if (state.roomMsgUnsub) {
        try { state.roomMsgUnsub(); } catch {}
        state.roomMsgUnsub = null;
      }
      renderChatRooms();
      renderActiveRoomHeader();
    });

    els["chat-search-input"].addEventListener("input", (e) => {
      state.roomSearch = e.target.value || "";
      renderChatRooms();
    });
    document.querySelectorAll("[data-room-filter]").forEach((pill) => {
      pill.addEventListener("click", () => {
        state.roomFilter = pill.dataset.roomFilter;
        document.querySelectorAll("[data-room-filter]").forEach((p) => {
          p.classList.toggle("active", p === pill);
        });
        renderChatRooms();
      });
    });

    els["sheet-month-input"].addEventListener("change", renderSheet);
    els["sheet-staff-filter"].addEventListener("change", renderSheet);
    els["sheet-export-csv"].addEventListener("click", handleExportCsv);
    els["fix-request-form"].addEventListener("submit", handleSubmitFixRequest);

    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.add("hidden");
      });
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
})();
