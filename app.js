/* 빵쮸 비서실 — 프런트엔드 */
(() => {
  "use strict";

  const STORAGE_KEY = "pickleOffice.v1";
  const SEOUL = "Asia/Seoul";

  /* ── 상태 ─────────────────────────────── */
  let base = null;          // data/state.json
  let store = load();       // localStorage + 동기화 데이터
  let remoteUpdatedAt = 0;
  let pollTimer = null;

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return Object.assign(empty(), JSON.parse(raw));
    } catch (e) { /* 무시 */ }
    return empty();
  }

  function empty() {
    return {
      messages: null,   // null = 아직 state.json 을 안 읽음
      notes: null,
      prefs: { motion: true, clay: false },
      fb: "",
      updatedAt: 0
    };
  }

  function save() {
    store.updatedAt = Date.now();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (e) { /* 무시 */ }
    pushRemote();
  }

  /* ── 유틸 ─────────────────────────────── */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null) node.setAttribute(k, v);
    }
    (Array.isArray(children) ? children : [children]).forEach((c) => {
      if (c) node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }

  function nowLabel() {
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: SEOUL, hour: "2-digit", minute: "2-digit", hour12: false
    }).format(new Date());
  }

  function todayLabel() {
    const parts = new Intl.DateTimeFormat("ko-KR", {
      timeZone: SEOUL, month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const m = (parts.find((p) => p.type === "month") || {}).value || "";
    const d = (parts.find((p) => p.type === "day") || {}).value || "";
    return `${m}-${d}`;
  }

  let toastTimer = null;
  function toast(text) {
    const t = $("#toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  /* ── 데이터 불러오기 ──────────────────── */
  async function fetchState() {
    const res = await fetch(`data/state.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error("state.json " + res.status);
    return res.json();
  }

  async function boot() {
    try {
      base = await fetchState();
      $("#connText").textContent = base.header ? base.header.connection || "실시간 연결" : "실시간 연결";
    } catch (e) {
      base = fallbackState();
      $("#connText").textContent = "오프라인 모드";
    }

    if (!store.messages) store.messages = base.meetingMessages.map((m) => ({ ...m, seed: true }));
    if (!store.notes) store.notes = base.notes.map((n) => ({ ...n, seed: true }));

    applyPrefs();
    renderAll();
    await pullRemote();
    startPolling();
  }

  function fallbackState() {
    return {
      header: { title: "빵쮸 비서실", owner: "지우님 전용", connection: "오프라인 모드" },
      banner: {
        badge: "👑 빵쮸 비서실 본부",
        headline: "지우 님, 비서들이 대기 중이에요",
        subline: "방을 눌러 들어가 보세요. 방마다 비서들이 일하고 있어요."
      },
      stats: { roomsActive: 3, membersOnline: 5 },
      rooms: [
        { id: "meeting", emoji: "🏛️", name: "대회의실", x: 22, y: 56, status: "회의 중", activity: "체험단 루틴 점검 회의", detail: "", members: ["빵쮸"], now: "정리 중", since: "15:40" },
        { id: "hq", emoji: "🎯", name: "지휘실", x: 47, y: 30, status: "지휘 중", activity: "아침 브리핑 준비", detail: "", members: ["빵쮸"], now: "날씨 확인", since: "15:57" },
        { id: "lounge", emoji: "☕", name: "라운지", x: 79, y: 63, status: "쉬는 중", activity: "코코아 타임", detail: "", members: ["포포"], now: "쉬는 중", since: "15:50" }
      ],
      assistants: [],
      meetingMessages: [],
      tasks: [],
      aiQuota: { note: "", items: [], resetAt: "" },
      notes: []
    };
  }

  /* ── Firebase Realtime Database (REST) ── */
  function fbEndpoint(path = "pickle-office.json") {
    const url = (store.fb || "").trim().replace(/\/+$/, "");
    if (!url) return null;
    return `${url}/${path}`;
  }

  async function pullRemote() {
    const ep = fbEndpoint();
    if (!ep) return;
    try {
      const res = await fetch(ep, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      if (data && data.updatedAt && data.updatedAt > (store.updatedAt || 0)) {
        store.messages = data.messages || store.messages;
        store.notes = data.notes || store.notes;
        store.updatedAt = data.updatedAt;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
        renderAll();
        setSyncStatus("☁️ 다른 기기와 맞췄어요.");
      }
    } catch (e) {
      setSyncStatus("☁️ 실시간 DB에 닿지 못했어요. 주소와 규칙을 확인해 주세요.");
    }
  }

  async function pushRemote() {
    const ep = fbEndpoint();
    if (!ep) return;
    try {
      const res = await fetch(ep, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: store.messages || [],
          notes: store.notes || [],
          updatedAt: store.updatedAt
        })
      });
      if (!res.ok) throw new Error(res.status);
      setSyncStatus("☁️ 실시간 DB에 저장했어요.");
    } catch (e) {
      setSyncStatus("☁️ 실시간 DB 저장에 실패했어요. 이 기기에는 저장됐어요.");
    }
  }

  function startPolling() {
    clearInterval(pollTimer);
    if (!store.fb) return;
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") pullRemote();
    }, 15000);
  }

  function setSyncStatus(text) {
    const s = $("#syncStatus");
    if (s) s.textContent = text;
  }

  /* ── 렌더 ─────────────────────────────── */
  function renderAll() {
    renderHeaderAndBanner();
    renderPins();
    renderRoomCards();
    renderThread();
    renderTasks();
    renderTeam();
    renderQuota();
    renderNotes();
  }

  function renderHeaderAndBanner() {
    const b = base.banner || {};
    $("#bannerHeadline").textContent = b.headline || "";
    $("#bannerSubline").textContent = b.subline || "";
    const badge = $(".bannerBadge");
    if (badge && b.badge) badge.textContent = b.badge;

    const st = base.stats || {};
    $("#pillRooms").innerHTML = "";
    $("#pillRooms").append(
      el("span", { class: "dot dotGreen" }),
      document.createTextNode(`${st.roomsActive || 0}개 방 가동`)
    );
    $("#pillMembers").innerHTML = "";
    $("#pillMembers").append(
      el("span", { text: "👥" }),
      document.createTextNode(` ON ${st.membersOnline || 0}명`)
    );
  }

  function renderPins() {
    const wrap = $("#pins");
    wrap.innerHTML = "";
    (base.rooms || []).forEach((room) => {
      const btn = el("button", {
        class: "pin",
        type: "button",
        "aria-label": `${room.name} 열기 — ${room.status}`,
        onclick: () => openRoom(room)
      }, [
        el("span", { class: "pinDot" }),
        document.createTextNode(`${room.emoji} ${room.name}`)
      ]);
      btn.style.setProperty("--x", (room.x || 50) + "%");
      btn.style.setProperty("--y", (room.y || 50) + "%");
      wrap.appendChild(btn);
    });
  }

  function renderRoomCards() {
    const wrap = $("#roomCards");
    wrap.innerHTML = "";
    (base.rooms || []).forEach((room) => {
      const card = el("button", { class: "roomCard", type: "button", onclick: () => openRoom(room) }, [
        el("span", { class: "rcEmoji", text: room.emoji || "🏠" }),
        el("span", { class: "rcBody" }, [
          el("span", { class: "rcTitle" }, [
            document.createTextNode(room.name),
            el("span", { class: "tag" + (room.status === "쉬는 중" ? " rest" : ""), text: room.status }),
          ]),
          el("span", { class: "rcSub", text: room.activity || "" }),
        ]),
        el("span", { class: "rcGo", text: "›" }),
      ]);
      wrap.appendChild(card);
    });
  }

  /* 방 모달 */
  let lastFocused = null;

  function openRoom(room) {
    $("#roomEmoji").textContent = room.emoji || "🏠";
    $("#roomTitle").textContent = room.name;
    $("#roomStatus").textContent = room.status;
    $("#roomActivity").textContent = room.activity || "";
    $("#roomDetail").textContent = room.detail || "";
    $("#roomNow").textContent = room.now || "-";
    $("#roomSince").textContent = room.since || "-";

    const members = $("#roomMembers");
    members.innerHTML = "";
    (room.members || []).forEach((name) => {
      const a = (base.assistants || []).find((x) => x.name === name);
      members.appendChild(
        el("span", { class: "memberChip" }, [
          el("span", { text: a ? a.emoji : "🧸" }),
          document.createTextNode(name),
        ])
      );
    });

    const enter = $("#roomEnter");
    enter.onclick = () => {
      closeModal("roomModal");
      switchTab("meeting");
      $("#msgInput").focus();
    };

    openModal("roomModal");
  }

  /* 회의실 */
  function renderThread() {
    const wrap = $("#thread");
    wrap.innerHTML = "";
    const list = store.messages || [];
    if (!list.length) {
      wrap.appendChild(el("div", { class: "empty", text: "아직 남긴 이야기가 없어요. 첫마디를 남겨 보세요!" }));
      return;
    }
    list.forEach((m) => {
      const mine = !!m.mine;
      wrap.appendChild(
        el("article", { class: "msg" + (mine ? " me" : "") }, [
          el("span", { class: "msgAvatar", text: mine ? "😊" : m.emoji || "🧸" }),
          el("div", { class: "msgBody" }, [
            el("div", { class: "msgHead" }, [
              el("strong", { text: mine ? "지우" : m.author || "비서" }),
              el("time", { text: m.time || "" }),
            ]),
            el("p", { class: "msgText", text: m.text || "" }),
          ]),
        ])
      );
    });
  }

  /* 작업실 */
  let taskFilter = "all";

  function renderTasks() {
    const wrap = $("#taskList");
    wrap.innerHTML = "";
    const all = base.tasks || [];
    const list = taskFilter === "all" ? all : all.filter((t) => t.status === taskFilter);
    if (!list.length) {
      wrap.appendChild(el("div", { class: "empty", text: "이 상태의 작업은 아직 없어요." }));
      return;
    }
    list.forEach((t) => {
      const statusClass = t.status === "예약" ? "done" : t.status === "대기" ? "wait" : "";
      const barFill = el("span");
      requestAnimationFrame(() => { barFill.style.width = `${Math.max(0, Math.min(100, t.progress || 0))}%`; });
      wrap.appendChild(
        el("article", { class: "task" }, [
          el("div", { class: "taskTop" }, [
            el("h3", { class: "taskTitle", text: t.title }),
            el("span", { class: "statusChip " + statusClass, text: t.status }),
          ]),
          el("p", { class: "taskDesc", text: t.desc || "" }),
          el("div", { class: "bar" }, [barFill]),
          el("div", { class: "taskMeta" }, [
            el("span", { text: `${t.emoji || "🧸"} ${t.owner || ""}` }),
            el("span", { text: `${t.repeat || ""} · ${t.progress || 0}%` }),
          ]),
        ])
      );
    });
  }

  /* 비서현황 */
  function renderTeam() {
    const wrap = $("#teamList");
    wrap.innerHTML = "";
    const list = base.assistants || [];
    if (!list.length) {
      wrap.appendChild(el("div", { class: "empty", text: "비서 정보를 불러오지 못했어요." }));
      return;
    }
    list.forEach((a) => {
      const avatar = el("div", { class: "memberAvatar" }, [el("span", { text: a.emoji || "🧸" })]);
      if (a.status === "online") avatar.appendChild(el("span", { class: "onDot" }));
      if (a.id === "bbangchyu") {
        avatar.innerHTML = "";
        avatar.appendChild(el("img", { src: "assets/bbangchyu.png", alt: "빵쮸", class: "avatarImg" }));
        if (a.status === "online") avatar.appendChild(el("span", { class: "onDot" }));
      }
      const barFill = el("span");
      requestAnimationFrame(() => { barFill.style.width = `${Math.max(0, Math.min(100, a.load || 0))}%`; });
      wrap.appendChild(
        el("article", { class: "member" }, [
          avatar,
          el("div", { class: "memberBody" }, [
            el("div", { class: "memberTop" }, [
              el("strong", { text: a.name }),
              el("span", { class: "memberRole", text: a.role || "" }),
            ]),
            el("p", { class: "memberTask", text: a.task || "" }),
            el("p", { class: "memberNote", text: a.note || "" }),
            el("div", { class: "loadRow" }, [
              el("div", { class: "bar" }, [barFill]),
              el("span", { class: "loadNum", text: `${a.load || 0}%` }),
            ]),
          ]),
        ])
      );
    });
  }

  /* AI 한도 */
  function renderQuota() {
    const q = base.aiQuota || {};
    $("#quotaNote").textContent = q.note || "오늘 비서실이 쓴 양이에요.";
    $("#quotaReset").textContent = q.resetAt ? `⏰ ${q.resetAt}에 다시 채워져요` : "";
    const wrap = $("#quotaList");
    wrap.innerHTML = "";
    (q.items || []).forEach((item) => {
      const pct = item.total ? Math.round((item.used / item.total) * 100) : 0;
      const fill = el("span");
      requestAnimationFrame(() => { fill.style.width = `${Math.min(100, pct)}%`; });
      wrap.appendChild(
        el("div", { class: "quota" }, [
          el("div", { class: "quotaTop" }, [
            el("strong", { text: item.label }),
            el("span", { text: `${item.used} / ${item.total} ${item.unit || ""} · ${pct}%` }),
          ]),
          el("div", { class: "bar" }, [fill]),
          el("p", { class: "quotaHint", text: item.hint || "" }),
        ])
      );
    });
  }

  /* 메모 */
  function renderNotes() {
    const wrap = $("#memoList");
    wrap.innerHTML = "";
    const list = (store.notes || []).slice().sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
    if (!list.length) {
      wrap.appendChild(el("div", { class: "empty", text: "메모가 비어 있어요. 생각나는 대로 적어 두세요!" }));
      return;
    }
    list.forEach((n) => {
      wrap.appendChild(
        el("article", { class: "memo" + (n.pinned ? " pinned" : "") }, [
          el("div", { class: "memoBody" }, [
            el("p", { class: "memoText", text: n.text }),
            el("p", { class: "memoTime", text: n.time || "" }),
          ]),
          el("div", { class: "memoActions" }, [
            el("button", {
              class: "iconBtn", type: "button",
              "aria-label": n.pinned ? "고정 해제" : "위로 고정",
              title: n.pinned ? "고정 해제" : "위로 고정",
              text: n.pinned ? "📌" : "📍",
              onclick: () => { n.pinned = !n.pinned; save(); renderNotes(); }
            }),
            el("button", {
              class: "iconBtn", type: "button",
              "aria-label": "메모 삭제", title: "삭제", text: "🗑️",
              onclick: () => { store.notes = store.notes.filter((x) => x.id !== n.id); save(); renderNotes(); toast("메모를 지웠어요"); }
            }),
          ]),
        ])
      );
    });
  }

  /* ── 탭 ───────────────────────────────── */
  function switchTab(name) {
    $$(".tab").forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle("isActive", on);
      t.setAttribute("aria-selected", String(on));
    });
    $$(".panel").forEach((p) => {
      p.hidden = false;
      p.classList.toggle("isActive", p.id === "panel-" + name);
    });
    $$(".banner, .chips").forEach((n) => { n.style.display = name === "map" || name === "meeting" ? "" : "none"; });
    if (location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ── 모달 ─────────────────────────────── */
  function openModal(id) {
    lastFocused = document.activeElement;
    const m = $("#" + id);
    m.hidden = false;
    document.body.style.overflow = "hidden";
    const focusable = m.querySelector("button, input, textarea");
    if (focusable) setTimeout(() => focusable.focus({ preventScroll: true }), 60);
  }

  function closeModal(id) {
    const m = $("#" + id);
    if (!m) return;
    m.hidden = true;
    document.body.style.overflow = "";
    if (lastFocused && lastFocused.focus) lastFocused.focus({ preventScroll: true });
  }

  /* ── 환경설정 ─────────────────────────── */
  function applyPrefs() {
    const p = store.prefs || {};
    document.body.classList.toggle("motion", p.motion !== false);
    document.body.classList.toggle("clayMode", !!p.clay);
    const motionChip = $("#chipMotion");
    if (motionChip) {
      motionChip.classList.toggle("isOn", p.motion !== false);
      motionChip.textContent = p.motion !== false ? "✨ 움직임 ON" : "✨ 움직임 OFF";
      motionChip.setAttribute("aria-pressed", String(p.motion !== false));
    }
    const clayChip = $("#chipClay");
    if (clayChip) {
      clayChip.classList.toggle("isOn", !!p.clay);
      clayChip.setAttribute("aria-pressed", String(!!p.clay));
    }
  }

  /* ── 이벤트 ───────────────────────────── */
  function bind() {
    $$(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));

    $("#chipMotion").addEventListener("click", () => {
      store.prefs.motion = !(store.prefs.motion !== false);
      applyPrefs(); save();
      toast(store.prefs.motion ? "움직임을 켰어요" : "움직임을 잠깐 껐어요");
    });

    $("#chipClay").addEventListener("click", () => {
      store.prefs.clay = !store.prefs.clay;
      applyPrefs(); save();
      toast(store.prefs.clay ? "클레이 느낌으로 바꿨어요 🧸" : "기본 느낌으로 돌아왔어요");
    });

    $("#chipBase").addEventListener("click", () => {
      store.prefs.clay = false; applyPrefs(); save();
      switchTab("map"); renderAll();
      toast("기본 오피스 맵이에요 🗺️");
    });

    $$("#taskFilters .filter").forEach((f) => {
      f.addEventListener("click", () => {
        taskFilter = f.dataset.filter;
        $$("#taskFilters .filter").forEach((x) => x.classList.toggle("isActive", x === f));
        renderTasks();
      });
    });

    $("#composer").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("#msgInput");
      const text = input.value.trim();
      if (!text) return;
      store.messages.push({
        id: "u" + Date.now(),
        author: "지우", emoji: "😊", mine: true,
        time: nowLabel(), text
      });
      input.value = "";
      save(); renderThread();
      toast("빵쮸에게 전했어요 💌");
      const t = $("#thread"); t.scrollTop = t.scrollHeight;
    });

    $("#msgInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        $("#composer").requestSubmit();
      }
    });

    $("#memoForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("#memoInput");
      const text = input.value.trim();
      if (!text) return;
      store.notes.unshift({ id: "n" + Date.now(), text, time: `${todayLabel()} ${nowLabel()}`, pinned: false });
      input.value = "";
      save(); renderNotes();
      toast("메모를 붙여 뒀어요 📝");
    });

    $("#openSettings").addEventListener("click", () => {
      $("#fbUrl").value = store.fb || "";
      setSyncStatus(
        store.fb
          ? "☁️ 실시간 DB에 연결되어 있어요. 15초마다 다른 기기와 맞춰요."
          : "아직 연결된 실시간 DB가 없어요. 지금은 이 기기에만 저장됩니다."
      );
      openModal("settingsModal");
    });

    $("#saveSync").addEventListener("click", () => {
      let url = $("#fbUrl").value.trim().replace(/\/+$/, "");
      if (url && !/^https:\/\//i.test(url)) {
        setSyncStatus("https:// 로 시작하는 Realtime Database 주소를 넣어 주세요.");
        return;
      }
      if (url && !/\.firebaseio\.com$|\.firebasedatabase\.app$/i.test(url) && !/firebase/i.test(url)) {
        setSyncStatus("파이어베이스 Realtime Database 주소가 맞는지 한 번만 확인해 주세요.");
        return;
      }
      store.fb = url;
      save();
      startPolling();
      pullRemote();
      setSyncStatus(url ? "☁️ 실시간 DB에 연결했어요." : "연결을 해제했어요. 이 기기에만 저장됩니다.");
      toast(url ? "실시간 동기화를 켰어요 ☁️" : "동기화를 껐어요");
    });

    $("#clearSync").addEventListener("click", () => {
      store.fb = "";
      $("#fbUrl").value = "";
      save();
      clearInterval(pollTimer);
      setSyncStatus("연결을 해제했어요. 이 기기에만 저장됩니다.");
    });

    $("#reloadState").addEventListener("click", async () => {
      try {
        base = await fetchState();
        const mine = (store.messages || []).filter((m) => m.mine);
        const myNotes = (store.notes || []).filter((n) => !n.seed);
        store.messages = base.meetingMessages.map((m) => ({ ...m, seed: true })).concat(mine);
        store.notes = base.notes.map((n) => ({ ...n, seed: true })).concat(myNotes);
        save(); renderAll();
        setSyncStatus("state.json 을 새로 읽었어요. 내가 남긴 건 그대로 뒀어요.");
        toast("최신 상태로 새로고침했어요");
      } catch (e) {
        setSyncStatus("state.json 을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      }
    });

    $$("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.close));
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        $$(".modal").forEach((m) => { if (!m.hidden) closeModal(m.id); });
      }
    });

    const img = $("#mapImg");
    if (img) {
      const hide = () => $("#mapLoading").classList.add("isHidden");
      if (img.complete) hide(); else img.addEventListener("load", hide);
      img.addEventListener("error", () => {
        $("#mapLoading").textContent = "오피스 그림을 불러오지 못했어요";
      });
    }

    window.addEventListener("hashchange", () => {
      const name = location.hash.replace("#", "");
      if (["map", "meeting", "work", "team", "quota", "memo"].includes(name)) switchTab(name);
    });
  }

  /* ── 시작 ─────────────────────────────── */
  document.addEventListener("DOMContentLoaded", () => {
    bind();
    const initial = location.hash.replace("#", "");
    switchTab(["map", "meeting", "work", "team", "quota", "memo"].includes(initial) ? initial : "map");
    boot();
  });
})();
