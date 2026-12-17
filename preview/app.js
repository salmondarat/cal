const state = {
  view: "today",
  calendarZoom: "Day",
  queueFilter: "All",
  queueLayout: "Board",
  selectedNoteId: "shot-list",
  noteQuery: "",
  composer: {
    platform: "TikTok",
    title: "Studio tour, part 2",
    caption:
      "A quiet walk through the studio before the shoot. Three setups, one take each.\n\nShot on the 24mm, window light only. Sound on for the room tone.",
    hashtags: ["#studiotour", "#behindthescenes", "#filmmaking"],
    date: "Fri, 6 Nov 2026",
    time: "19:00",
    addToCalendar: true,
    notifyBefore: true,
    allowComments: true,
    allowDuet: true,
    allowStitch: false,
    discloseBranded: false,
    previewMode: "Phone",
  },
  timeline: [
    { time: "08:30", icon: "event", title: "Morning run", sub: "5.2 km · 34 min · personal", tag: "Personal" },
    { time: "09:00", icon: "video", title: "Team standup", sub: "Zoom · 30 min · 4 people", tag: "Work" },
    { time: "10:00", icon: "focus", title: "Deep work — Q1 plan", sub: "Focus block · 90 min", tag: "Work" },
    { time: "12:30", icon: "pin", title: "Lunch with Mara", sub: "Café Kitsuné · Le Marais", tag: "Personal" },
    { time: "15:00", icon: "event", title: "Dentist", sub: "20 min travel · Dr. Moreau", tag: "Personal" },
    { time: "18:40", icon: "plane", title: "Flight BA117", sub: "LHR → JFK · check-in opens 15:40", badge: "On time", badgeType: "mint" },
    { time: "19:00", icon: "post", title: "Post — Studio tour, part 2", sub: "TikTok · Direct Post · 0:34", badge: "Scheduled", badgeType: "dark", featured: true, action: "composer" },
    { time: "20:30", icon: "note", title: "Note — Shot list for Friday", sub: "Pinned to today · edited 12:04", tag: "Note", action: "notes" },
    { time: "21:30", icon: "moon", title: "Wind down", sub: "Reminder · 30 min", tag: "Personal" },
  ],
  tasks: [
    { id: "t1", title: "Send October invoice", meta: "MONEY · TODAY", due: "18:00", done: false },
    { id: "t2", title: "Confirm dentist insurance", meta: "PERSONAL · TODAY", due: "14:30", done: false },
    { id: "t3", title: "Clear sound licence for Studio tour", meta: "STUDIO · THIS WEEK", due: "Sat", done: true },
    { id: "t4", title: "Pack 24mm lens & ND filter", meta: "TRAVEL · THIS WEEK", due: "Sat", done: false },
    { id: "t5", title: "Export Q1 roadmap slides", meta: "WORK · THIS WEEK", due: "Sun", done: false },
  ],
  queuePosts: [
    { id: "q1", day: "MON", num: "2", title: "Studio reset, take 1", status: "Draft", meta: "Draft · no time yet", dur: "0:22" },
    { id: "q2", day: "TUE", num: "3", title: "Paris in the rain", status: "Draft", meta: "Draft · no time yet", dur: "0:18" },
    { id: "q3", day: "WED", num: "4", title: "Studio tour, part 1", status: "Scheduled", meta: "19:00 · TikTok", dur: "0:28" },
    { id: "q4", day: "THU", num: "5", title: "Three setups, one take", status: "Draft", meta: "Draft · no time yet", dur: "0:31" },
    { id: "q5", day: "FRI", num: "6", title: "Studio tour, part 2", status: "Scheduled", meta: "19:00 · TikTok", dur: "0:34", today: true },
    { id: "q6", day: "SAT", num: "7", title: "B-roll teaser", status: "Scheduled", meta: "20:00 · TikTok", dur: "0:15" },
    { id: "q7", day: "SUN", num: "8", title: "Weekly roundup", status: "Failed", meta: "Failed 18:00", dur: "0:41" },
  ],
  notes: [
    {
      id: "shot-list",
      title: "Shot list for Friday",
      preview: "Three setups, one take each...",
      time: "Fri 12:04",
      tag: "#studio",
      pinned: true,
      body: "Wide of the room first, 24mm, window light only. Let the room settle before anyone walks in — the first two seconds decide whether it gets watched.",
      steps: [
        "Wide — the room, 24mm, window light",
        "Hands on the console, close, no faces",
        "Walk-out, tracking, one take only",
      ],
      callout: "The studio is quiet until 19:00. Use the room tone, don't score it.",
      outcome: "A 0:34 cut, posted at 19:00. The caption is already written; the sound licence task has to close before it goes.",
      tags: ["#studio", "#shotlist", "#post", "#friday"],
    },
    {
      id: "lisbon",
      title: "Lisbon, 26–29 Nov",
      preview: "Flight lands 21:55. Hotel is...",
      time: "Thu 09:20",
      tag: "#travel",
      pinned: false,
      body: "Evening arrival into LIS. Keep Friday morning light for street light tests around Alfama before the afternoon client walkthrough.",
      steps: ["Airport transfer 22:20", "Morning light walk 08:00", "Client studio check 14:00"],
      callout: "Bring the compact tripod and spare USB-C battery.",
      outcome: "Two short travel reels queued for the weekend.",
      tags: ["#travel", "#lisbon"],
    },
    {
      id: "q1-plan",
      title: "Q1 plan — the argument",
      preview: "Start with the cost of waiting...",
      time: "Wed 18:41",
      tag: "#studio",
      pinned: false,
      body: "Shipping cadence beats polish when the format is short-form. Two reliable weekly slots outperform sporadic bursts.",
      steps: ["Lock Tuesday & Friday 19:00 slots", "Batch B-roll on Thursdays", "Review retention weekly"],
      callout: "Keep the timeline single-threaded so nothing collides.",
      outcome: "Used in Friday 10:00 Deep work block.",
      tags: ["#studio", "#q1"],
    },
  ],
  tikTokConnected: true,
  retryPolicy: true,
  paletteIdx: 0,
};

const mainArea = document.getElementById("main-area");
const toastEl = document.getElementById("toast");

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toastEl.hidden = true;
  }, 2600);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function iconSvg(kind) {
  const icons = {
    event: '<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2.5" y="3.5" width="13" height="12" rx="2"/><path d="M6 2v3M12 2v3M2.5 7.5h13"/></svg>',
    video: '<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="4.5" width="10" height="9" rx="1.8"/><path d="M12 7.5l4-2v7l-4-2"/></svg>',
    focus: '<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 4h8M9 4v10M5 14h8"/></svg>',
    pin: '<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 15.5s5-4.4 5-8.2A5 5 0 004 7.3C4 11.1 9 15.5 9 15.5z"/><circle cx="9" cy="7.3" r="1.5"/></svg>',
    plane: '<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M15.5 9.5l-5-1.5-2-5.5-1.5.5 1 5-4 1.5-1.5-1-1 .5 1.5 2.5-1.5 2.5 1 .5 1.5-1 4 1.5-1 5 1.5.5 2-5.5 5-1.5z"/></svg>',
    post: '<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M11 3v8.5a2.5 2.5 0 11-2-2.45V6.5a5.5 5.5 0 005 3"/></svg>',
    note: '<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4.5 2.5h6.5l3 3v10a1 1 0 01-1 1h-8.5a1 1 0 01-1-1v-12a1 1 0 011-1z"/><path d="M11 2.5v3h3"/></svg>',
    moon: '<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M13.8 11.4A5.5 5.5 0 016.6 4.2a5.5 5.5 0 107.2 7.2z"/></svg>',
  };
  return icons[kind] || icons.event;
}

function setView(view) {
  state.view = view;
  document.querySelectorAll("[data-nav]").forEach((el) => {
    const target = el.getAttribute("data-nav");
    el.classList.toggle("active", target === view || (view === "composer" && target === "queue"));
  });
  render();
}

function render() {
  document.getElementById("queue-badge").textContent = String(state.queuePosts.length);
  if (state.view === "today") renderToday();
  else if (state.view === "calendar") renderCalendar();
  else if (state.view === "queue") renderQueue();
  else if (state.view === "tasks") renderTasks();
  else if (state.view === "notes") renderNotes();
  else if (state.view === "composer") renderComposer();
  else if (state.view === "flights") renderFlights();
  else if (state.view === "weather") renderWeather();
  else if (state.view === "account") renderAccount();
  else if (state.view === "settings") renderSettings();
}

function renderToday() {
  const dueTasks = state.tasks.filter((t) => !t.done).slice(0, 2);
  mainArea.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Today</h1>
        <div class="page-sub">
          <span class="mono">Fri 06 Nov 2026</span>
          <span>3 events · ${state.tasks.filter((t) => !t.done).length} tasks · 1 post goes out at 19:00</span>
        </div>
      </div>
      <div class="header-actions">
        <div class="segmented" role="group" aria-label="Calendar zoom">
          ${["Day", "Week", "Month"]
            .map(
              (z) =>
                `<button class="seg-btn ${state.calendarZoom === z ? "active" : ""}" data-zoom="${z}">${z}</button>`
            )
            .join("")}
        </div>
        <button class="btn btn-primary" id="btn-top-add">+ Add</button>
      </div>
    </div>

    <div class="card summary-strip">
      <div class="summary-cell">
        <div class="summary-kicker">Now</div>
        <div class="summary-clock mono">13:42</div>
      </div>
      <div class="summary-cell">
        <div class="summary-kicker">Next</div>
        <div class="summary-title">Dentist</div>
        <div class="summary-meta mono">15:00 · in 1h 18m</div>
      </div>
      <div class="summary-cell">
        <div class="summary-kicker">Post goes out</div>
        <div class="summary-title">${escapeHtml(state.composer.title)}</div>
        <div class="summary-meta mono">${state.composer.time} · in 5h 18m · ${state.composer.platform}</div>
      </div>
    </div>

    <div class="today-grid">
      <section class="card">
        <div class="panel-head">
          <span class="panel-title">The day</span>
          <span class="panel-meta mono">Fri 6 Nov · ${state.timeline.length} items</span>
        </div>
        <div class="timeline-list">
          ${state.timeline
            .map(
              (item) => `
            <div class="timeline-row ${item.featured ? "featured-navy" : ""}" ${item.action ? `data-jump="${item.action}"` : ""}>
              <div class="row-time mono">${escapeHtml(item.time)}</div>
              <div class="row-icon">${iconSvg(item.icon)}</div>
              <div>
                <div class="row-title">${escapeHtml(item.title)}</div>
                <div class="row-sub">${escapeHtml(item.sub)}</div>
              </div>
              <div>
                ${
                  item.badge
                    ? `<span class="badge badge-${item.badgeType}">${escapeHtml(item.badge)}</span>`
                    : `<span class="row-tag">${escapeHtml(item.tag || "")}</span>`
                }
              </div>
            </div>
          `
            )
            .join("")}
        </div>
        <button class="quick-add-bar" id="btn-inline-add">
          <span>+ &nbsp; Add to the day — event, task, note or post</span>
          <span class="kbd">⌘K</span>
        </button>
      </section>

      <aside class="right-rail">
        <div class="card rail-card">
          <div class="rail-head">
            <span class="rail-title">Next post</span>
            <span class="badge badge-lavender">Scheduled</span>
          </div>
          <div class="video-thumb" data-jump="composer">
            <span class="video-thumb-label">${state.composer.platform} · Direct Post</span>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><polygon points="7,5 15,10 7,15"/></svg>
            <span class="video-thumb-time mono">0:34</span>
          </div>
          <div class="summary-title">${escapeHtml(state.composer.title)}</div>
          <div class="summary-meta mono">Today ${state.composer.time} · ${state.composer.platform} · 0:34</div>
          <button class="open-composer-btn" data-jump="composer">
            <span>Open composer</span>
            <span>→</span>
          </button>
        </div>

        <div class="card rail-card weather-card">
          <div class="rail-head">
            <span class="rail-title">Weather</span>
            <span class="panel-meta">Rue de Rivoli</span>
          </div>
          <div class="weather-main">
            <div class="weather-temp">18°</div>
            <div>
              <div class="summary-title">Cloudy</div>
              <div class="summary-meta mono">H 19° · L 12°</div>
            </div>
          </div>
          <div class="weather-hours mono">
            <div><div class="weather-hour-time">14:00</div><strong>18°</strong></div>
            <div><div class="weather-hour-time">15:00</div><strong>18°</strong></div>
            <div><div class="weather-hour-time">16:00</div><strong>17°</strong></div>
            <div><div class="weather-hour-time">17:00</div><strong>16°</strong></div>
            <div><div class="weather-hour-time">18:00</div><strong>15°</strong></div>
          </div>
          <div class="summary-meta" style="margin-top:10px">Rain starts 18:00 · the shoot is indoors</div>
        </div>

        <div class="card rail-card">
          <div class="rail-head">
            <span class="rail-title">Next flight</span>
            <span class="badge badge-mint">On time</span>
          </div>
          <div class="summary-title" style="font-size:17px">LHR → JFK</div>
          <div class="summary-meta">BA117 · Terminal 5</div>
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:10px">
            <span class="mono" style="font-size:15px;font-weight:600">18:40 – 21:55</span>
            <span class="summary-meta mono">Check-in 15:40</span>
          </div>
        </div>

        <div class="card rail-card">
          <div class="rail-head">
            <span class="rail-title">Tasks</span>
            <span class="panel-meta">${state.tasks.filter((t) => !t.done).length} open</span>
          </div>
          ${dueTasks
            .map(
              (t) => `
            <div class="task-row" data-toggle-task="${t.id}">
              <div class="task-check-wrap">
                <span class="checkbox ${t.done ? "checked" : ""}">${t.done ? "✓" : ""}</span>
                <span class="task-label ${t.done ? "done" : ""}">${escapeHtml(t.title)}</span>
              </div>
              <span class="panel-meta mono">${escapeHtml(t.due)}</span>
            </div>
          `
            )
            .join("")}
          <button class="btn-link" style="margin-top:8px" data-jump="tasks">View all tasks</button>
        </div>
      </aside>
    </div>
  `;

  mainArea.querySelectorAll("[data-zoom]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.calendarZoom = btn.getAttribute("data-zoom");
      if (state.calendarZoom !== "Day") setView("calendar");
      else render();
    })
  );
  mainArea.querySelectorAll("[data-jump]").forEach((el) =>
    el.addEventListener("click", () => setView(el.getAttribute("data-jump")))
  );
  mainArea.querySelectorAll("[data-toggle-task]").forEach((el) =>
    el.addEventListener("click", () => toggleTask(el.getAttribute("data-toggle-task")))
  );
  document.getElementById("btn-top-add").addEventListener("click", openPalette);
  document.getElementById("btn-inline-add").addEventListener("click", openPalette);
}

function renderCalendar() {
  const days = ["Mon 2", "Tue 3", "Wed 4", "Thu 5", "Fri 6", "Sat 7", "Sun 8"];
  mainArea.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">${state.calendarZoom}</h1>
        <div class="page-sub"><span class="mono">02 – 08 Nov 2026</span><span>14 events · 3 posts scheduled</span></div>
      </div>
      <div class="header-actions">
        <div class="segmented">
          ${["Day", "Week", "Month"]
            .map((z) => `<button class="seg-btn ${state.calendarZoom === z ? "active" : ""}" data-zoom="${z}">${z}</button>`)
            .join("")}
        </div>
        <button class="btn btn-primary" id="cal-add">+ Add</button>
      </div>
    </div>
    <div class="card" style="padding:18px">
      <div class="queue-board">
        ${days
          .map((d, i) => {
            const isFri = i === 4;
            return `
              <div class="queue-col ${isFri ? "today-col" : ""}">
                <div class="queue-day-head">
                  <div class="queue-day-name">${d.split(" ")[0].toUpperCase()}</div>
                  <div class="queue-day-num">${d.split(" ")[1]}</div>
                </div>
                <div class="queue-card" style="background:${isFri ? "var(--tint-lavender)" : "var(--canvas)"}">
                  <div class="mono" style="font-size:11px;color:var(--steel)">09:00</div>
                  <div class="queue-card-title">${isFri ? "Team standup" : i % 2 === 0 ? "Studio block" : "Focus"}</div>
                  <div class="queue-card-meta">Work · 60m</div>
                </div>
                ${
                  isFri
                    ? `<div class="queue-card" style="background:var(--brand-navy);color:#fff" data-jump="composer">
                        <div class="mono" style="font-size:11px;color:rgba(255,255,255,.7)">19:00</div>
                        <div class="queue-card-title">Studio tour, part 2</div>
                        <div class="queue-card-meta" style="color:rgba(255,255,255,.7)">TikTok · Scheduled</div>
                      </div>`
                    : ""
                }
              </div>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
  mainArea.querySelectorAll("[data-zoom]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.calendarZoom = btn.getAttribute("data-zoom");
      if (state.calendarZoom === "Day") setView("today");
      else renderCalendar();
    })
  );
  mainArea.querySelectorAll("[data-jump]").forEach((el) =>
    el.addEventListener("click", () => setView(el.getAttribute("data-jump")))
  );
  document.getElementById("cal-add").addEventListener("click", openPalette);
}

function renderQueue() {
  const filtered = state.queuePosts.filter((p) => {
    if (state.queueFilter === "All") return true;
    if (state.queueFilter === "Drafts") return p.status === "Draft";
    return p.status === state.queueFilter;
  });
  const badgeClass = (s) => (s === "Scheduled" ? "lavender" : s === "Failed" ? "rose" : "gray");

  mainArea.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Queue</h1>
        <div class="page-sub">${state.queuePosts.length} posts this week · ${state.queuePosts.filter((p) => p.status === "Scheduled").length} scheduled · next goes out at 19:00</div>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" data-jump="composer">New post</button>
      </div>
    </div>

    <div class="card">
      <div class="filter-bar">
        <div class="pill-tabs">
          ${["All", "Scheduled", "Drafts", "Failed"]
            .map((f) => `<button class="pill-tab ${state.queueFilter === f ? "active" : ""}" data-qfilter="${f}">${f}</button>`)
            .join("")}
        </div>
        <div class="segmented">
          ${["Board", "List"]
            .map((l) => `<button class="seg-btn ${state.queueLayout === l ? "active" : ""}" data-qlayout="${l}">${l}</button>`)
            .join("")}
        </div>
      </div>

      ${
        state.queueLayout === "Board"
          ? `<div class="queue-board">
              ${filtered
                .map(
                  (p) => `
                <div class="queue-col ${p.today ? "today-col" : ""}">
                  <div class="queue-day-head">
                    <div class="queue-day-name">${p.day}</div>
                    <div class="queue-day-num">${p.num}</div>
                  </div>
                  <div class="queue-card ${p.status === "Failed" ? "failed" : ""}" data-qcard="${p.id}">
                    <span class="badge badge-${badgeClass(p.status)}">${p.status}</span>
                    <div class="queue-thumb">
                      <span>▶</span>
                      <span class="queue-thumb-dur mono">${p.dur}</span>
                    </div>
                    <div class="queue-card-title">${escapeHtml(p.title)}</div>
                    <div class="queue-card-meta mono">${escapeHtml(p.meta)}</div>
                  </div>
                </div>
              `
                )
                .join("")}
            </div>`
          : `<div class="timeline-list">
              ${filtered
                .map(
                  (p) => `
                <div class="timeline-row" data-qcard="${p.id}" style="cursor:pointer">
                  <div class="row-time mono">${p.day} ${p.num}</div>
                  <div class="row-icon">${iconSvg("post")}</div>
                  <div>
                    <div class="row-title">${escapeHtml(p.title)}</div>
                    <div class="row-sub mono">${escapeHtml(p.meta)} · ${p.dur}</div>
                  </div>
                  <span class="badge badge-${badgeClass(p.status)}">${p.status}</span>
                </div>
              `
                )
                .join("")}
            </div>`
      }
    </div>

    <div class="today-grid" style="margin-top:16px">
      <div class="card" style="padding:18px 20px">
        <div class="rail-head"><span class="panel-title">Recently published</span><span class="panel-meta">Last 7 days</span></div>
        <div class="timeline-row"><div class="row-time mono">Thu 5</div><div class="row-icon">${iconSvg("post")}</div><div><div class="row-title">Studio tour, part 1</div><div class="row-sub mono">19:00 · TikTok</div></div><span class="mono" style="color:var(--brand-green);font-size:12px">4.2k views · 312 likes</span></div>
        <div class="timeline-row"><div class="row-time mono">Tue 3</div><div class="row-icon">${iconSvg("post")}</div><div><div class="row-title">Paris in the rain</div><div class="row-sub mono">18:30 · TikTok</div></div><span class="mono" style="color:var(--brand-green);font-size:12px">1.8k views · 96 likes</span></div>
      </div>

      <div class="card" style="padding:18px 20px">
        <div class="panel-title" style="margin-bottom:12px">How the queue behaves</div>
        <div style="margin-bottom:12px"><strong style="font-size:13px">Retry policy</strong><div class="summary-meta">Three attempts, 15s apart, then it waits for you.</div></div>
        <div style="margin-bottom:12px"><strong style="font-size:13px">Timezone</strong><div class="summary-meta">Posts fire in the timezone you schedule in — GMT+1.</div></div>
        <button class="btn-link" data-jump="settings">Open queue settings</button>
      </div>
    </div>
  `;

  mainArea.querySelectorAll("[data-qfilter]").forEach((b) =>
    b.addEventListener("click", () => {
      state.queueFilter = b.getAttribute("data-qfilter");
      renderQueue();
    })
  );
  mainArea.querySelectorAll("[data-qlayout]").forEach((b) =>
    b.addEventListener("click", () => {
      state.queueLayout = b.getAttribute("data-qlayout");
      renderQueue();
    })
  );
  mainArea.querySelectorAll("[data-jump]").forEach((b) =>
    b.addEventListener("click", () => setView(b.getAttribute("data-jump")))
  );
  mainArea.querySelectorAll("[data-qcard]").forEach((card) =>
    card.addEventListener("click", () => {
      const post = state.queuePosts.find((p) => p.id === card.getAttribute("data-qcard"));
      if (post.status === "Failed") {
        document.getElementById("failed-modal").hidden = false;
      } else {
        state.composer.title = post.title;
        setView("composer");
      }
    })
  );
}

function renderTasks() {
  mainArea.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Tasks</h1>
        <div class="page-sub">${state.tasks.filter((t) => !t.done).length} open · ${state.tasks.filter((t) => t.done).length} completed</div>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" id="tasks-add">+ Add task</button>
      </div>
    </div>

    <div class="card" style="padding:14px 20px">
      ${state.tasks
        .map(
          (t) => `
        <div class="task-row" data-toggle-task="${t.id}" style="border-bottom:1px solid var(--hairline-soft);padding:12px 0">
          <div class="task-check-wrap">
            <span class="checkbox ${t.done ? "checked" : ""}">${t.done ? "✓" : ""}</span>
            <div>
              <div class="task-label ${t.done ? "done" : ""}" style="font-weight:500">${escapeHtml(t.title)}</div>
              <div class="mono" style="font-size:11px;color:var(--steel)">${escapeHtml(t.meta)}</div>
            </div>
          </div>
          <span class="mono" style="font-size:12px;color:var(--steel)">${escapeHtml(t.due)}</span>
        </div>
      `
        )
        .join("")}
    </div>
  `;
  mainArea.querySelectorAll("[data-toggle-task]").forEach((el) =>
    el.addEventListener("click", () => toggleTask(el.getAttribute("data-toggle-task")))
  );
  document.getElementById("tasks-add").addEventListener("click", openPalette);
}

function renderNotes() {
  const list = state.notes.filter(
    (n) =>
      n.title.toLowerCase().includes(state.noteQuery.toLowerCase()) ||
      n.body.toLowerCase().includes(state.noteQuery.toLowerCase())
  );
  const active = state.notes.find((n) => n.id === state.selectedNoteId) || state.notes[0];

  mainArea.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Notes</h1>
        <div class="page-sub">${state.notes.length} notes · 1 pinned · #post notes become drafts in the queue</div>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" id="btn-new-note">+ Note</button>
      </div>
    </div>

    <div class="notes-layout">
      <div class="card notes-list-pane">
        <input class="search-input" id="note-search" placeholder="Search notes..." value="${escapeHtml(state.noteQuery)}" />
        ${list
          .map(
            (n) => `
          <button class="note-list-item ${n.id === active.id ? "active" : ""}" data-note-id="${n.id}">
            <div class="note-list-title">${escapeHtml(n.title)}</div>
            <div class="note-list-preview">${escapeHtml(n.preview)}</div>
            <div class="note-list-foot mono"><span>${escapeHtml(n.time)}</span><span>${escapeHtml(n.tag)}</span></div>
          </button>
        `
          )
          .join("")}
      </div>

      <article class="card note-editor-pane">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <span class="mono" style="font-size:12px;color:var(--steel)">${escapeHtml(active.tag)} · ${escapeHtml(active.time)}</span>
          ${active.pinned ? '<span class="badge badge-lavender">Pinned</span>' : ""}
        </div>
        <h2 style="margin:0 0 18px;font-size:24px;font-weight:600;letter-spacing:-0.01em">${escapeHtml(active.title)}</h2>
        <p style="color:var(--charcoal);margin:0 0 16px">${escapeHtml(active.body)}</p>
        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:16px">
          ${active.steps
            .map(
              (s, idx) =>
                `<div style="display:flex;gap:12px"><span class="mono" style="color:var(--primary);font-weight:600">0${idx + 1}</span><span>${escapeHtml(s)}</span></div>`
            )
            .join("")}
        </div>
        <div class="note-callout">${escapeHtml(active.callout)}</div>
        <h4 style="margin:18px 0 6px;font-size:14px">What this becomes</h4>
        <p style="color:var(--charcoal);margin:0 0 18px">${escapeHtml(active.outcome)}</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:18px">
          ${active.tags.map((t, i) => `<span class="tag-chip ${i > 2 ? "neutral" : ""}">${escapeHtml(t)}</span>`).join("")}
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="btn btn-dark" id="btn-turn-draft">Turn into a post draft</button>
          <button class="btn btn-secondary" id="btn-pin-note">${active.pinned ? "Pinned to today" : "Pin to today"}</button>
        </div>
      </article>
    </div>
  `;

  document.getElementById("note-search").addEventListener("input", (e) => {
    state.noteQuery = e.target.value;
    renderNotes();
  });
  mainArea.querySelectorAll("[data-note-id]").forEach((b) =>
    b.addEventListener("click", () => {
      state.selectedNoteId = b.getAttribute("data-note-id");
      renderNotes();
    })
  );
  document.getElementById("btn-turn-draft").addEventListener("click", () => {
    state.composer.title = active.title;
    state.composer.caption = active.body;
    setView("composer");
    showToast("Draft loaded in Composer");
  });
  document.getElementById("btn-pin-note").addEventListener("click", () => {
    active.pinned = !active.pinned;
    renderNotes();
    showToast(active.pinned ? "Pinned to Today" : "Unpinned");
  });
  document.getElementById("btn-new-note").addEventListener("click", openPalette);
}

function renderComposer() {
  const c = state.composer;
  mainArea.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Compose</h1>
        <div class="page-sub">Draft · ${escapeHtml(c.title)} · ${c.platform}</div>
      </div>
      <div class="header-actions">
        <button class="btn btn-secondary" id="comp-draft">Save draft</button>
        <button class="btn btn-primary" id="comp-schedule">Schedule post</button>
      </div>
    </div>

    <div class="composer-grid">
      <div class="card" style="padding:18px">
        <div class="rail-head">
          <span class="panel-title">Media</span>
          <span class="panel-meta mono">1 video · 0:34 · 1080 × 1920</span>
        </div>
        <div class="video-thumb" style="height:150px">
          <svg width="24" height="24" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><polygon points="7,5 15,10 7,15"/></svg>
          <span class="video-thumb-time mono">0:34</span>
        </div>
        <div class="segmented" style="margin:10px 0 14px;width:100%;justify-content:space-between">
          ${["TikTok", "Instagram", "YouTube"]
            .map((p) => `<button class="seg-btn ${c.platform === p ? "active" : ""}" style="flex:1" data-platform="${p}">${p}</button>`)
            .join("")}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <label class="field-label" style="margin:0" for="comp-caption">Caption</label>
          <span class="mono panel-meta" id="cap-count">${c.caption.length} / 2200</span>
        </div>
        <textarea class="textarea" id="comp-caption">${escapeHtml(c.caption)}</textarea>
        <div style="margin-top:10px;display:flex;justify-content:space-between;align-items:center">
          <button class="btn-link" id="btn-rewrite">Rewrite for ${c.platform}</button>
          <span class="panel-meta mono">Shorter, hook first</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:12px">
          ${c.hashtags.map((h) => `<span class="tag-chip">${escapeHtml(h)}</span>`).join("")}
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="card" style="padding:18px">
          <div class="panel-title" style="margin-bottom:12px">When it goes out</div>
          <label class="field-label">Date</label>
          <input class="search-input" style="background:var(--canvas);margin-bottom:10px" value="${escapeHtml(c.date)}" readonly />
          <label class="field-label">Time</label>
          <input class="search-input mono" style="background:var(--canvas);margin-bottom:12px" value="${escapeHtml(c.time)}" readonly />
          <div style="background:var(--tint-mint);color:var(--brand-green);padding:10px 12px;border-radius:var(--r-md);font-size:12px;margin-bottom:12px">
            <strong>Best slot this week</strong><br/>Your audience is awake 19:00–21:00
          </div>
          <div class="switch-row">
            <span>Add to my calendar</span>
            <button class="switch ${c.addToCalendar ? "on" : ""}" data-switch="addToCalendar"><span class="switch-knob"></span></button>
          </div>
          <div class="switch-row">
            <span>Notify me before posting</span>
            <button class="switch ${c.notifyBefore ? "on" : ""}" data-switch="notifyBefore"><span class="switch-knob"></span></button>
          </div>
        </div>

        <div class="card" style="padding:18px">
          <div class="panel-title" style="margin-bottom:8px">Posting options</div>
          <div class="switch-row"><span>Allow comments</span><button class="switch ${c.allowComments ? "on" : ""}" data-switch="allowComments"><span class="switch-knob"></span></button></div>
          <div class="switch-row"><span>Allow Duet</span><button class="switch ${c.allowDuet ? "on" : ""}" data-switch="allowDuet"><span class="switch-knob"></span></button></div>
          <div class="switch-row"><span>Allow Stitch</span><button class="switch ${c.allowStitch ? "on" : ""}" data-switch="allowStitch"><span class="switch-knob"></span></button></div>
        </div>
      </div>

      <div class="card" style="padding:18px">
        <div class="rail-head">
          <span class="panel-title">Preview</span>
          <span class="panel-meta mono">${c.platform} · 9:16</span>
        </div>
        <div class="phone-preview">
          <div style="text-align:center;font-size:11px;color:rgba(255,255,255,0.6)">Following &nbsp; <strong>For You</strong></div>
          <div style="align-self:center;opacity:0.8">▶</div>
          <div>
            <div style="font-weight:600;font-size:12.5px;margin-bottom:4px">@powercal.studio</div>
            <div style="font-size:11.5px;color:rgba(255,255,255,0.82);line-height:1.4" id="phone-cap">${escapeHtml(c.caption.slice(0, 95))}</div>
          </div>
        </div>
      </div>
    </div>
  `;

  mainArea.querySelectorAll("[data-platform]").forEach((b) =>
    b.addEventListener("click", () => {
      state.composer.platform = b.getAttribute("data-platform");
      renderComposer();
    })
  );
  mainArea.querySelectorAll("[data-switch]").forEach((s) =>
    s.addEventListener("click", () => {
      const k = s.getAttribute("data-switch");
      state.composer[k] = !state.composer[k];
      renderComposer();
    })
  );
  document.getElementById("comp-caption").addEventListener("input", (e) => {
    state.composer.caption = e.target.value;
    document.getElementById("cap-count").textContent = `${e.target.value.length} / 2200`;
    document.getElementById("phone-cap").textContent = e.target.value.slice(0, 95);
  });
  document.getElementById("btn-rewrite").addEventListener("click", () => {
    state.composer.caption = "Three studio setups in 34 seconds. Shot on the 24mm, window light only.";
    renderComposer();
    showToast("Caption tightened for " + state.composer.platform);
  });
  document.getElementById("comp-draft").addEventListener("click", () => {
    showToast("Saved as draft");
  });
  document.getElementById("comp-schedule").addEventListener("click", () => {
    showToast(`Scheduled for ${state.composer.date} at ${state.composer.time}`);
    setView("queue");
  });
}

function renderFlights() {
  mainArea.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Flights</h1><div class="page-sub">Upcoming travel · synced to Today</div></div></div>
    <div class="card" style="padding:22px;max-width:560px">
      <div class="rail-head"><span class="panel-title">London → New York</span><span class="badge badge-mint">On time</span></div>
      <div style="font-size:26px;font-weight:600;margin-bottom:4px">LHR → JFK</div>
      <div class="summary-meta" style="margin-bottom:14px">British Airways BA117 · Terminal 5 · Gate B42 · Seat 14A</div>
      <div class="mono" style="font-size:15px;font-weight:600">18:40 – 21:55 · 8h 15m</div>
    </div>
  `;
}

function renderWeather() {
  mainArea.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Weather</h1><div class="page-sub">Rue de Rivoli, Paris</div></div></div>
    <div class="card rail-card weather-card" style="max-width:460px;padding:22px">
      <div class="weather-main"><div class="weather-temp">18°</div><div><div class="summary-title">Cloudy</div><div class="summary-meta mono">H 19° · L 12°</div></div></div>
      <div class="weather-hours mono">
        <div><div class="weather-hour-time">14:00</div><strong>18°</strong></div>
        <div><div class="weather-hour-time">15:00</div><strong>18°</strong></div>
        <div><div class="weather-hour-time">16:00</div><strong>17°</strong></div>
        <div><div class="weather-hour-time">17:00</div><strong>16°</strong></div>
        <div><div class="weather-hour-time">18:00</div><strong>15°</strong></div>
      </div>
      <p style="margin:14px 0 0;font-size:13px">Rain starts 18:00 — the 19:00 studio shoot is indoors.</p>
    </div>
  `;
}

function renderAccount() {
  mainArea.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Connected account</h1><div class="page-sub">Publishing permissions & status</div></div></div>
    <div class="card" style="padding:22px;max-width:540px;display:flex;justify-content:space-between;align-items:center">
      <div>
        <div class="summary-title">TikTok · @powercal.studio</div>
        <div class="summary-meta">${state.tikTokConnected ? "Connected · Direct Post enabled" : "Disconnected"}</div>
      </div>
      <button class="btn ${state.tikTokConnected ? "btn-secondary" : "btn-primary"}" id="toggle-tiktok" style="${state.tikTokConnected ? "color:var(--semantic-error);border-color:rgba(224,49,49,0.3)" : ""}">
        ${state.tikTokConnected ? "Disconnect" : "Connect TikTok"}
      </button>
    </div>
  `;
  document.getElementById("toggle-tiktok").addEventListener("click", () => {
    state.tikTokConnected = !state.tikTokConnected;
    renderAccount();
    showToast(state.tikTokConnected ? "TikTok connected" : "TikTok disconnected");
  });
}

function renderSettings() {
  mainArea.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Settings</h1><div class="page-sub">Workspace defaults</div></div></div>
    <div class="card" style="padding:20px;max-width:540px">
      <div class="switch-row">
        <div><strong>Automatic retry on upload failure</strong><div class="summary-meta">Three attempts, 15s apart</div></div>
        <button class="switch ${state.retryPolicy ? "on" : ""}" id="toggle-retry"><span class="switch-knob"></span></button>
      </div>
      <div class="switch-row" style="border-top:1px solid var(--hairline-soft);margin-top:8px;padding-top:14px">
        <div><strong>Timezone</strong><div class="summary-meta">Posts fire in the timezone you schedule in</div></div>
        <span class="mono">GMT+1</span>
      </div>
    </div>
  `;
  document.getElementById("toggle-retry").addEventListener("click", () => {
    state.retryPolicy = !state.retryPolicy;
    renderSettings();
  });
}

function toggleTask(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (t) {
    t.done = !t.done;
    render();
  }
}

/* Quick-Add Command Palette */
const paletteModal = document.getElementById("quick-add-modal");
const paletteInput = document.getElementById("palette-input");
const paletteBody = document.getElementById("palette-body");

function openPalette() {
  paletteModal.hidden = false;
  paletteInput.value = "";
  state.paletteIdx = 0;
  renderPalette();
  setTimeout(() => paletteInput.focus(), 20);
}

function closePalette() {
  paletteModal.hidden = true;
}

function getPaletteItems() {
  const q = paletteInput.value.trim();
  const createItems = [
    { section: "CREATE", label: q ? `New post — ${q}` : "New post — Studio tour, part 3", meta: "19:00 · TikTok", kbd: "↵", run: () => { if (q) state.composer.title = q; closePalette(); setView("composer"); } },
    { label: q ? `New event — ${q}` : "New event", meta: "Tomorrow 10:00 – 11:30 · Focus", kbd: "E", run: () => { state.timeline.push({ time: "22:00", icon: "event", title: q || "Focus block", sub: "Added from Quick Add", tag: "Personal" }); closePalette(); setView("today"); showToast("Event added to Today"); } },
    { label: q ? `New task — ${q}` : "New task", meta: "Lands in Today", kbd: "T", run: () => { state.tasks.unshift({ id: "t" + Date.now(), title: q || "Review rough cut", meta: "TODAY", due: "Today", done: false }); closePalette(); setView("tasks"); showToast("Task added"); } },
    { label: q ? `New note — ${q}` : "New note", meta: "Pinned to Friday", kbd: "N", run: () => { closePalette(); setView("notes"); showToast("Opened Notes"); } },
  ];
  const jumpItems = [
    { section: "JUMP TO", label: "Today", meta: "9 items", run: () => { closePalette(); setView("today"); } },
    { label: "Queue", meta: `${state.queuePosts.length} posts`, run: () => { closePalette(); setView("queue"); } },
    { label: "Flights", meta: "BA117 tonight", run: () => { closePalette(); setView("flights"); } },
    { label: "Weather", meta: "Rain from 18:00", run: () => { closePalette(); setView("weather"); } },
  ];
  return [...createItems, ...jumpItems];
}

function renderPalette() {
  const items = getPaletteItems();
  paletteBody.innerHTML = items
    .map(
      (it, idx) => `
    ${it.section ? `<div class="palette-section">${it.section}</div>` : ""}
    <button class="palette-item ${idx === state.paletteIdx ? "active" : ""}" data-pidx="${idx}">
      <div>
        <div style="font-weight:500">${escapeHtml(it.label)}</div>
        <div class="mono" style="font-size:11px;opacity:0.75">${escapeHtml(it.meta)}</div>
      </div>
      ${it.kbd ? `<span class="kbd">${it.kbd}</span>` : ""}
    </button>
  `
    )
    .join("");
  paletteBody.querySelectorAll("[data-pidx]").forEach((btn) =>
    btn.addEventListener("click", () => {
      items[Number(btn.getAttribute("data-pidx"))].run();
    })
  );
}

paletteInput.addEventListener("input", () => {
  state.paletteIdx = 0;
  renderPalette();
});
paletteModal.addEventListener("click", (e) => {
  if (e.target === paletteModal) closePalette();
});

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (paletteModal.hidden) openPalette();
    else closePalette();
  } else if (!paletteModal.hidden) {
    const items = getPaletteItems();
    if (e.key === "Escape") closePalette();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      state.paletteIdx = (state.paletteIdx + 1) % items.length;
      renderPalette();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      state.paletteIdx = (state.paletteIdx - 1 + items.length) % items.length;
      renderPalette();
    } else if (e.key === "Enter") {
      e.preventDefault();
      items[state.paletteIdx].run();
    }
  }
});

/* Publish Failed Modal */
const failedModal = document.getElementById("failed-modal");
document.getElementById("failed-dismiss").addEventListener("click", () => (failedModal.hidden = true));
document.getElementById("failed-edit").addEventListener("click", () => {
  failedModal.hidden = true;
  state.composer.title = "Weekly roundup";
  setView("composer");
});
document.getElementById("failed-retry").addEventListener("click", () => {
  const p = state.queuePosts.find((x) => x.id === "q7");
  if (p) {
    p.status = "Scheduled";
    p.meta = "Retrying · TikTok";
  }
  failedModal.hidden = true;
  render();
  showToast("Retrying upload — Scheduled");
});

/* Sidebar & Mobile Nav */
document.querySelectorAll("[data-nav]").forEach((el) =>
  el.addEventListener("click", () => setView(el.getAttribute("data-nav")))
);

render();
