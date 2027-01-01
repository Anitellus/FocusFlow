// ============================================================================
// Sectioncut Tally | Operator, projects and screen routing (js/app.js)
// ============================================================================

let isPlaying = false;
let timerInterval = null;
let heartbeatCounter = 0;
let currentMode = 'operator';   // 'operator' | 'architect'
let currentView = 'plan';       // 'plan' | 'parked' | 'progress'
let activeSlicerTarget = null;  // { projectId, taskId }
let pendingSwap = null;         // { incomingId, role, outgoingId }
let activePostDocProjectId = null;
let breakInterval = null;
let lastPausedTaskRef = null;   // { projectId, taskId } for the anchor modal

const CLOSED_PAGE_ALLOWANCE_MS = 15 * 60 * 1000;   // time credited after the page itself is closed
const ANCHOR_MIN_SEC = 60;                          // shorter sessions pause without asking for a note
const PACE_BOUNDARY_SEC = 90 * 60;
const MAX_SESSION_SEC = 4 * 3600;
const READINESS_LABEL = { slice: L.ready, spike: L.spike, boulder: L.boulder };

// Older names for the Architect tabs still work.
const VIEW_ALIAS = { board: 'plan', map: 'plan', vault: 'parked', ledger: 'progress', analytics: 'progress' };

// ============================================================================
// 1. SMALL HELPERS
// ============================================================================

function getActiveTask() {
    const p = getActiveProject();
    return p ? (p.tasks || []).find(t => t.id === p.activeTaskId) || null : null;
}

function readinessTagHTML(task, short = false) {
    const r = getTaskReadiness(task);
    const text = short ? { slice: L.readyShort, spike: L.spikeShort, boulder: L.boulderShort }[r] : READINESS_LABEL[r];
    return `<span class="tag tag-${r}">${text}</span>`;
}

function formatDurationPrecise(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m ${String(s).padStart(2, '0')}s`;
}

function phaseIndexLabel(i) { return String(i + 1).padStart(2, '0'); }

function isTypingTarget(el) {
    if (!el || el === document.body) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || el.isContentEditable;
}

// ============================================================================
// 2. MODE ROUTER (OPERATOR vs. ARCHITECT)
// ============================================================================

function enterOperatorMode() {
    if (TreeScopeEngine.isFullscreen) TreeScopeEngine.toggleFullscreen();
    currentMode = 'operator';
    showMode();
    renderApp();
}

function enterArchitectMode(view) {
    if (isPlaying) {
        const sec = pauseTimer({});
        UI.toast(`${L.dial} paused for planning · ${formatDurationPrecise(sec)} logged`);
    }
    if (isNightStudioOpen()) closeNightStudio();
    if (currentMode !== 'architect') PlanView.followCurrentTask();
    currentMode = 'architect';
    showMode();
    switchView(view || currentView);
}

function showMode() {
    const op = currentMode === 'operator';
    document.getElementById('view-operator').classList.toggle('hidden', !op);
    document.getElementById('view-architect').classList.toggle('hidden', op);
    document.getElementById('mode-btn-operator').classList.toggle('is-active', op);
    document.getElementById('mode-btn-architect').classList.toggle('is-active', !op);
}

function switchView(view) {
    view = VIEW_ALIAS[view] || view;
    if (view === 'calendar' || view === 'horizons') { PlanView.pane = 'calendar'; view = 'plan'; }
    if (currentMode !== 'architect') { enterArchitectMode(view); return; }
    if (view !== 'plan' && TreeScopeEngine.isFullscreen) TreeScopeEngine.toggleFullscreen();
    currentView = view;
    ['plan', 'parked', 'progress'].forEach(key => {
        document.getElementById(`view-${key}-container`).classList.toggle('hidden', key !== view);
        document.getElementById(`arch-tab-${key}`).classList.toggle('is-active', key === view);
    });
    renderArchitectView();
}

function renderArchitectView() {
    if (currentView === 'plan') PlanView.render();
    else if (currentView === 'parked') renderParkedView();
    else Ledger.render();
    safeCreateIcons();
}

// ============================================================================
// 3. DRAFTING DIAL
// ============================================================================

const DIAL = { r: 128, c: 2 * Math.PI * 128, haloR: 156, haloC: 2 * Math.PI * 156 };

function buildDialSVG(svg) {
    const ns = 'http://www.w3.org/2000/svg';
    let ticks = '';
    for (let i = 0; i < 60; i++) {
        const major = i % 5 === 0;
        const a = (i / 60) * Math.PI * 2;
        const r1 = 150, r2 = major ? 138 : 144;
        const x1 = 160 + r1 * Math.sin(a), y1 = 160 - r1 * Math.cos(a);
        const x2 = 160 + r2 * Math.sin(a), y2 = 160 - r2 * Math.cos(a);
        ticks += `<line class="dial-tick${major ? ' major' : ''}" x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}"/>`;
    }
    svg.setAttribute('xmlns', ns);
    svg.innerHTML = `
        <circle class="dial-breath" cx="160" cy="160" r="152"/>
        <circle class="dial-face" cx="160" cy="160" r="150"/>
        ${ticks}
        <g transform="rotate(-90 160 160)">
            <circle class="dial-track" cx="160" cy="160" r="${DIAL.r}"/>
            <circle class="dial-arc" data-dial-arc cx="160" cy="160" r="${DIAL.r}" stroke-dasharray="${DIAL.c.toFixed(2)}" stroke-dashoffset="${DIAL.c.toFixed(2)}"/>
            <circle class="dial-halo" data-dial-halo cx="160" cy="160" r="${DIAL.haloR}" stroke-dasharray="${DIAL.haloC.toFixed(2)}" stroke-dashoffset="${DIAL.haloC.toFixed(2)}"/>
        </g>
        <circle cx="160" cy="160" r="112" fill="none" stroke="currentColor" stroke-opacity=".12" stroke-width="1" stroke-dasharray="2 4"/>`;
}

function updateDials() {
    const task = getActiveTask();
    const actual = task ? task.actualTime : 0;
    const est = task && task.estimatedTime > 0 ? task.estimatedTime : 0;
    const target = est || 1800;
    const over = !!task && est > 0 && actual > est;
    const r = task ? getTaskReadiness(task) : 'slice';

    let state = L.dialReady;
    if (!task) state = 'No task yet';
    else if (task.isCompleted) state = 'Done';
    else if (isPlaying) state = over ? `${Math.max(1, Math.floor((actual - est) / 60))} ${L.dialOver}` : L.dialRunning;
    else if (r === 'boulder') state = L.dialBoulder;
    else if (actual > 0) state = L.dialPaused;

    let box = L.openFlow;
    if (task && r === 'boulder') box = L.dialBoulderHint;
    else if (est > 0) box = `${Math.round(est / 60)}-minute limit`;

    document.querySelectorAll('.dial').forEach(dial => {
        dial.classList.toggle('is-running', isPlaying);
        dial.classList.toggle('is-over', over);
        dial.classList.toggle('glow-on', appState.breathingGlow !== false);
        const arc = dial.querySelector('[data-dial-arc]');
        const halo = dial.querySelector('[data-dial-halo]');
        const progress = Math.min(actual / target, 1);
        if (arc) arc.style.strokeDashoffset = (DIAL.c * (1 - progress)).toFixed(2);
        if (halo) {
            const ot = over ? Math.min((actual - est) / est, 1) : 0;
            halo.style.strokeDashoffset = (DIAL.haloC * (1 - ot)).toFixed(2);
        }
        const t = dial.querySelector('[data-dial-time]');
        if (t) t.textContent = formatClock(actual);
        const s = dial.querySelector('[data-dial-state]');
        if (s) s.textContent = state;
        const b = dial.querySelector('[data-dial-box]');
        if (b) b.textContent = box;
    });

    updateDocumentTitle();
}

function updateDocumentTitle() {
    const task = getActiveTask();
    if (isPlaying && task) {
        document.title = `● ${formatClock(task.actualTime)} — ${task.title} | Sectioncut Tally`;
    } else {
        document.title = 'Sectioncut Tally';
    }
}

// ============================================================================
// 4. TIMER ENGINE (timestamp-based: no drift, survives background tabs & reloads)
// ============================================================================

function toggleTimer() {
    const task = getActiveTask();
    const proj = getActiveProject();
    if (isPlaying) {
        pauseTimer({ askAnchor: true });
        return;
    }
    if (!task || task.isCompleted) {
        if (isNightStudioOpen()) closeNightStudio();
        openStart(getActiveRoot() ? 'task' : 'project');
        return;
    }
    // Anti-paralysis guardrail: tasks that are too big are split before the clock starts.
    if (getTaskReadiness(task) === 'boulder') {
        openTaskSlicerModal(proj.id, task.id);
        return;
    }
    // Spikes auto-box 20 minutes if no box is set.
    if (getTaskReadiness(task) === 'spike' && !task.estimatedTime) task.estimatedTime = 20 * 60;
    startTimer();
}

function startTimer() {
    const task = getActiveTask();
    const proj = getActiveProject();
    if (!task || !proj) return;

    const live = appState.liveSession;
    if (live && live.deviceId !== DEVICE_ID && Date.now() - live.startedAt < MAX_SESSION_SEC * 1000) {
        UI.toast(`Heads up: a clock is also running on your ${live.deviceLabel || 'other device'}.`, { tone: 'warn', duration: 5000 });
    }
    // A pause of 10+ minutes resets the continuous-focus counter for the 90-minute boundary.
    if (!appState.lastPausedAt || Date.now() - new Date(appState.lastPausedAt).getTime() > 10 * 60 * 1000) {
        appState.continuousFocusSeconds = 0;
    }
    const now = Date.now();
    appState.activeTimerSession = {
        taskId: task.id,
        projectId: proj.id,
        startedAt: now,
        baseTask: task.actualTime || 0,
        baseProj: proj.totalTimeSpent || 0,
        baseCont: appState.continuousFocusSeconds || 0,
        mode: isNightStudioOpen() ? 'studio' : 'bench',
        lastBeat: now
    };
    appState.liveSession = { deviceId: DEVICE_ID, deviceLabel: DEVICE_LABEL, taskId: task.id, taskTitle: task.title, startedAt: now };
    if (!task.startedAt) task.startedAt = new Date(now).toISOString();
    beginTicking();
    saveStateLocally();
    playSound('start');
    renderApp();
}

function beginTicking() {
    isPlaying = true;
    clearInterval(timerInterval);
    timerInterval = setInterval(timerTick, 1000);
    scheduleNextAudioJitter();
}

function applyElapsed(atMs) {
    const s = appState.activeTimerSession;
    if (!s) return 0;
    const elapsed = Math.min(MAX_SESSION_SEC, Math.max(0, Math.floor(((atMs || Date.now()) - s.startedAt) / 1000)));
    const task = findTask(s.projectId, s.taskId);
    const proj = findProject(s.projectId);
    if (task) task.actualTime = s.baseTask + elapsed;
    if (proj) proj.totalTimeSpent = s.baseProj + elapsed;
    appState.continuousFocusSeconds = (s.baseCont || 0) + elapsed;
    return elapsed;
}

function timerTick() {
    const s = appState.activeTimerSession;
    if (!s || !findTask(s.projectId, s.taskId)) { stopTimerForExternalChange(); return; }
    applyElapsed();
    // The stopwatch keeps running in a background tab. If the device slept past the
    // break, only the time up to the break is counted.
    if (appState.continuousFocusSeconds >= PACE_BOUNDARY_SEC) {
        const breakAt = s.startedAt + Math.max(0, PACE_BOUNDARY_SEC - (s.baseCont || 0)) * 1000;
        const rested = Math.floor((Date.now() - breakAt) / 1000);
        pauseTimer({ endAt: breakAt });
        triggerCompulsoryBreak(rested);
        return;
    }
    if (++heartbeatCounter >= 15) {
        heartbeatCounter = 0;
        s.lastBeat = Date.now();
        saveStateLocally({ silent: true });
    }
    updateDials();
}

// Stops the clock, logs the session segment, and returns its length in seconds.
function pauseTimer({ endAt = null, askAnchor = false, completed = false } = {}) {
    if (!isPlaying || !appState.activeTimerSession) { isPlaying = false; return 0; }
    const s = appState.activeTimerSession;
    const end = Math.max(s.startedAt, endAt || Date.now());
    const elapsed = applyElapsed(end);
    isPlaying = false;
    clearInterval(timerInterval);
    stopAudioJitter();

    const task = findTask(s.projectId, s.taskId);
    const proj = findProject(s.projectId);
    if (elapsed >= 4) {
        appState.sessionLogs.push({
            id: 'sess-' + generateId(),
            kind: 'session',
            taskId: s.taskId,
            taskTitle: task ? task.title : ((appState.liveSession && appState.liveSession.taskTitle) || 'Work session'),
            projectId: s.projectId,
            projectTitle: proj ? proj.title : 'Project',
            startedAt: new Date(s.startedAt).toISOString(),
            endedAt: new Date(end).toISOString(),
            durationSeconds: elapsed,
            mode: s.mode || 'bench',
            completedTask: !!completed
        });
    }
    appState.activeTimerSession = null;
    if (appState.liveSession && appState.liveSession.deviceId === DEVICE_ID) appState.liveSession = null;
    appState.lastPausedAt = new Date(end).toISOString();
    if (task && !completed) task.pausedAt = new Date(end).toISOString();
    saveStateLocally();
    if (!completed) playSound('pause');
    renderApp();

    if (askAnchor && task && elapsed >= ANCHOR_MIN_SEC) {
        lastPausedTaskRef = { projectId: s.projectId, taskId: s.taskId };
        document.getElementById('anchor-paused-time').textContent = formatDurationPrecise(elapsed);
        document.getElementById('anchor-stopped').value = '';
        document.getElementById('anchor-next').value = '';
        UI.openModal('anchor-modal');
    }
    return elapsed;
}

// Used when the running task disappears (import, remote delete) or external state changes.
function stopTimerForExternalChange() {
    if (!isPlaying && !appState.activeTimerSession) return;
    if (!isPlaying) { appState.activeTimerSession = null; return; }
    pauseTimer({});
}

function confirmAnchor() {
    const ref = lastPausedTaskRef;
    const task = ref ? findTask(ref.projectId, ref.taskId) : null;
    const stopped = document.getElementById('anchor-stopped').value.trim();
    const next = document.getElementById('anchor-next').value.trim();
    if (task && (stopped || next)) {
        task.lastParkedContext = {
            whereStopped: stopped,
            next60sAction: next,
            parkedAt: new Date().toISOString()
        };
        saveStateLocally();
    }
    lastPausedTaskRef = null;
    UI.closeModal('anchor-modal');
    renderApp();
}

function skipAnchor() {
    lastPausedTaskRef = null;
    UI.closeModal('anchor-modal');
}

// Recover a session that was running when the page was closed or reloaded.
function recoverTimerSession() {
    const s = appState.activeTimerSession;
    if (!s) return;
    const task = findTask(s.projectId, s.taskId);
    if (!task || task.isCompleted || !s.startedAt) { appState.activeTimerSession = null; saveStateLocally({ silent: true }); return; }
    const lastBeat = s.lastBeat || s.startedAt;
    const gap = Date.now() - lastBeat;
    appState.activeProjectId = s.projectId;
    const proj = findProject(s.projectId);
    if (proj) proj.activeTaskId = s.taskId;
    if (gap < 2 * 60 * 1000) {
        applyElapsed();
        beginTicking();
        UI.toast(`${L.dial} still running`, { tone: 'ok' });
    } else {
        // The page was closed for a while: credit time up to the last heartbeat plus the
        // short allowance, then close the session.
        isPlaying = true;
        const sec = pauseTimer({ endAt: Math.min(Date.now(), lastBeat + CLOSED_PAGE_ALLOWANCE_MS) });
        UI.toast(`Recovered ${formatDurationPrecise(sec)} from an interrupted session`, { tone: 'ok', duration: 5000 });
    }
}

// Background tabs tick slowly, so catch up as soon as the page is visible again.
document.addEventListener('visibilitychange', () => { if (!document.hidden && isPlaying) timerTick(); });

window.addEventListener('pagehide', () => {
    if (isPlaying && appState.activeTimerSession) {
        applyElapsed();
        appState.activeTimerSession.lastBeat = Date.now();
        saveStateLocally({ silent: true });
    }
});

// --- 90-minute pace boundary ---
function triggerCompulsoryBreak(alreadyRested = 0) {
    const overlay = document.getElementById('pace-overlay');
    const display = document.getElementById('pace-countdown');
    const btn = document.getElementById('pace-dismiss');
    overlay.classList.remove('hidden');
    let remaining = Math.max(1, 180 - alreadyRested);
    btn.disabled = true;
    btn.textContent = 'Resting…';
    display.textContent = formatClock(remaining);
    clearInterval(breakInterval);
    breakInterval = setInterval(() => {
        remaining--;
        display.textContent = formatClock(remaining);
        if (remaining <= 0) {
            clearInterval(breakInterval);
            btn.disabled = false;
            btn.textContent = 'Back to work';
            playSound('step');
        }
    }, 1000);
}

function dismissCompulsoryBreak() {
    document.getElementById('pace-overlay').classList.add('hidden');
    appState.continuousFocusSeconds = 0;
    appState.lastPausedAt = null;
    saveStateLocally();
    renderApp();
}

// ============================================================================
// 5. COMPLETION (Tally Stamp)
// ============================================================================

function completeActiveTask() {
    const task = getActiveTask();
    const proj = getActiveProject();
    if (!task || task.isCompleted) {
        UI.toast('No open task to finish.');
        return;
    }
    if (isPlaying) {
        pauseTimer({ completed: true });
    } else {
        logCompletion(task, proj);
    }
    markTaskDone(task);
    playSound('complete');
    UI.stamp(`DONE // ${formatDurationPrecise(task.actualTime)}`, task.title);
    advanceToNextTask(proj);
    saveStateLocally();
    renderApp();
}

function logCompletion(task, proj) {
    appState.sessionLogs.push({
        id: 'sess-' + generateId(),
        kind: 'complete',
        taskId: task.id,
        taskTitle: task.title,
        projectId: proj.id,
        projectTitle: proj.title,
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        durationSeconds: 0,
        mode: 'bench',
        completedTask: true
    });
}

function markTaskDone(task) {
    task.isCompleted = true;
    task.isOnDeck = false;
    task.completionDate = new Date().toISOString();
    task.lastParkedContext = null;
}

// Next up first, then the same list, then the rest of the project.
function advanceToNextTask(proj) {
    proj.activeTaskId = null;
    const next = getNextUp(getRootProject(proj), 1)[0];
    if (!next) return;
    appState.activeProjectId = next.project.id;
    next.project.activeTaskId = next.task.id;
}

// ============================================================================
// 6. OPERATOR: ONE TASK, ONE STOPWATCH
// ============================================================================

function projectScope(rootId) { return [findProject(rootId), ...getAllDescendants(rootId)].filter(Boolean); }
function openTasksIn(proj) { return (proj.tasks || []).filter(t => !t.isCompleted); }

// The list the current task lives in. Falls through to the next list with open
// tasks so finishing one part of a project always leads into the next.
function resolveCurrentList(root) {
    const scope = projectScope(root.id);
    const active = findProject(appState.activeProjectId);
    if (isPlaying && active) return active;
    const phase = findProject(root.activePhaseId);
    const inPhase = phase ? projectScope(phase.id) : [];
    const pick = (active && scope.includes(active) && openTasksIn(active).length ? active : null)
        || inPhase.find(p => openTasksIn(p).length)
        || scope.find(p => openTasksIn(p).length)
        || (active && scope.includes(active) ? active : null)
        || getLeafProjects(root.id)[0] || root;
    appState.activeProjectId = pick.id;
    return pick;
}

function getActiveRoot() {
    const root = getRootProject(getActiveProject());
    return root && !root.isParked && !root.completedAt ? root : null;
}

// Pinned tasks first, then whatever comes next in the project. Never the current one.
function getNextUp(root, max = 3) {
    const current = getActiveTask();
    const picked = getOnDeckTasksForRoot(root.id);
    const list = getActiveProject();
    const scope = projectScope(root.id);
    const at = Math.max(0, scope.indexOf(list));
    [...scope.slice(at), ...scope.slice(0, at)].forEach(p => openTasksIn(p).forEach(t => {
        if (!picked.some(e => e.task.id === t.id)) picked.push({ task: t, project: p });
    }));
    return picked.filter(e => !current || e.task.id !== current.id).slice(0, max);
}

function renderOperator() {
    const root = getActiveRoot();
    const task = root ? getActiveTask() : null;
    const hasTask = !!task && !task.isCompleted;
    document.getElementById('start-card').classList.toggle('hidden', hasTask);
    document.getElementById('bench-card').classList.toggle('hidden', !hasTask);
    document.getElementById('details-card').classList.toggle('hidden', !hasTask);
    if (!hasTask) { renderStartCard(root); return; }

    const list = getActiveProject();
    document.getElementById('bench-project').textContent = list.id === root.id ? root.title : `${root.title} · ${list.title}`;
    document.getElementById('stage-title').textContent = task.title;
    const kind = getTaskReadiness(task);
    const tag = document.getElementById('stage-tag');
    tag.className = `tag tag-${kind} ${kind === 'slice' ? 'hidden' : ''}`;
    tag.textContent = READINESS_LABEL[kind];

    document.getElementById('btn-start').innerHTML = startButtonHTML(task);

    renderLeftOff();
    renderToday();
    renderDetails(root, task);
}

function startButtonHTML(task) {
    const note = task && task.lastParkedContext;
    const hasNote = !!note && !!(note.whereStopped || note.next60sAction);
    const [icon, text] = isPlaying ? ['pause', 'Pause']
        : getTaskReadiness(task) === 'boulder' ? ['scissors', L.sliceIt]
        : ['play', hasNote ? 'Pick up here' : task && task.actualTime > 0 ? 'Resume' : 'Start'];
    return `<i data-lucide="${icon}" class="w-5 h-5"></i> ${text}`;
}

function renderStartCard(root) {
    const card = document.getElementById('start-card');
    const total = root ? projectStats(root).total : 0;
    if (root && total > 0) {
        card.innerHTML = `
            <span class="mini-stamp">All done</span>
            <h1 class="start-title">Every task in ${esc(root.title)} is finished</h1>
            <p class="start-text">Add the next task, or mark the whole project as finished.</p>
            <div class="start-actions">
                <button class="btn btn-cut btn-xl" onclick="openStart('task')"><i data-lucide="plus" class="w-5 h-5"></i> Add a task</button>
                <button class="btn btn-lg" onclick="finishProject('${root.id}')">Mark project finished</button>
            </div>`;
        return;
    }
    const parked = getParkedRootProjects().length;
    card.innerHTML = `
        <h1 class="start-title">${root ? `What's the first task for ${esc(root.title)}?` : 'What would you like to work on?'}</h1>
        <p class="start-text">${root ? 'One small task is enough to begin.' : 'Name a project and one small task. You can plan the rest later.'}</p>
        <div class="start-actions">
            <button class="btn btn-cut btn-xl" onclick="openStart('${root ? 'task' : 'project'}')">Start here <i data-lucide="arrow-right" class="w-5 h-5"></i></button>
            ${!root && parked ? `<button class="btn btn-lg" onclick="enterArchitectMode('parked')">Pick up a parked project (${parked})</button>` : ''}
        </div>`;
}

// One line, only when there is something to pick up again.
function renderLeftOff() {
    const mount = document.getElementById('left-off');
    const task = getActiveTask();
    const live = appState.liveSession;
    let html = '';
    if (live && live.deviceId !== DEVICE_ID && Date.now() - live.startedAt < MAX_SESSION_SEC * 1000) {
        const since = new Date(live.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        html += `<div class="left-off"><span class="pulse-dot"></span><span class="left-off-text">Already running on your ${esc(live.deviceLabel || 'other device')} since ${since}: ${esc(live.taskTitle)}</span></div>`;
    }
    const note = task && !isPlaying ? task.lastParkedContext : null;
    if (note && (note.whereStopped || note.next60sAction)) {
        const text = [note.whereStopped, note.next60sAction ? `Start again by: ${note.next60sAction}` : ''].filter(Boolean).join(' · ');
        html += `
            <div class="left-off" title="${esc(text)}">
                <b>Where I left off</b><span class="left-off-text">${esc(text)}</span>
                <button class="btn-icon" onclick="dismissLeftOff()" aria-label="Clear this note" title="Clear this note"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
            </div>`;
    }
    mount.innerHTML = html;
}

function dismissLeftOff() {
    const task = getActiveTask();
    if (task) { task.lastParkedContext = null; saveStateLocally(); }
    renderApp();
}

function renderToday() {
    const today = getLocalFormattedDate();
    let sec = 0;
    (appState.sessionLogs || []).forEach(l => {
        if (l.kind === 'session' && getLocalFormattedDate(new Date(l.endedAt)) === today) sec += l.durationSeconds || 0;
    });
    const done = allProjects().flatMap(p => p.tasks || [])
        .filter(t => t.isCompleted && t.completionDate && getLocalFormattedDate(new Date(t.completionDate)) === today).length;
    const parts = [];
    if (done) parts.push(`${done} task${done === 1 ? '' : 's'} done`);
    if (sec >= 60) parts.push(formatTimeHuman(sec));
    document.getElementById('today-line').textContent = parts.length ? `Today: ${parts.join(' · ')}` : '';
}

function activateTask(projectId, taskId) {
    const p = findProject(projectId);
    if (!p) return;
    if (isPlaying && appState.activeTimerSession.taskId !== taskId) pauseTimer({});
    appState.activeProjectId = projectId;
    p.activeTaskId = taskId;
    const root = getRootProject(p);
    const phase = getPhaseOf(p);
    if (root && phase) root.activePhaseId = phase.id;
    saveStateLocally();
    renderApp();
    document.getElementById('view-operator').scrollTo({ top: 0, behavior: 'smooth' });
}

function toggleTaskOnDeck(projectId, taskId, e) {
    if (e) e.stopPropagation();
    const p = findProject(projectId);
    const t = findTask(projectId, taskId);
    if (!t) return;
    if (!t.isOnDeck && getOnDeckTasksForRoot(getRootProject(p).id).length >= 3) {
        UI.toast('Next up holds 3 tasks. Finish or remove one first.', { tone: 'warn' });
        return;
    }
    t.isOnDeck = !t.isOnDeck;
    saveStateLocally();
    renderApp();
}

function switchToProject(rootId) {
    const root = findProject(rootId);
    if (!root) return;
    if (isPlaying) pauseTimer({});
    appState.activeProjectId = rootId;
    saveStateLocally();
    renderApp();
}

// ============================================================================
// 7. DETAILS DRAWER (next up, this task, this project)
// ============================================================================

function toggleDetails() {
    appState.detailsOpen = !appState.detailsOpen;
    saveStateLocally({ silent: true });
    renderApp();
}

function renderDetails(root, task) {
    const open = !!appState.detailsOpen;
    document.getElementById('details-toggle').setAttribute('aria-expanded', String(open));
    document.getElementById('details-body').classList.toggle('hidden', !open);
    if (!open) return;

    const next = getNextUp(root);
    document.getElementById('next-up').innerHTML = next.length === 0
        ? `<p class="text-xs text-muted sm:col-span-3">This is the last open task in the project.</p>`
        : next.map(e => `
            <button class="rail-card" onclick="activateTask('${e.project.id}', '${e.task.id}')" title="Switch to this task">
                <span class="rail-title">${e.task.isOnDeck ? '<span class="text-ochre">★</span> ' : ''}${esc(e.task.title)}</span>
                <span class="rail-meta">${esc(e.project.id === root.id ? root.title : e.project.title)}</span>
            </button>`).join('');

    const values = {
        'spec-notes': task.notes || '',
        'spec-readiness': getTaskReadiness(task),
        'spec-box': task.estimatedTime > 0 ? Math.round(task.estimatedTime / 60) : '',
        'spec-date': task.deadline || ''
    };
    Object.keys(values).forEach(id => {
        const el = document.getElementById(id);
        if (document.activeElement !== el) el.value = values[id];
    });
    renderMicroSteps(task);
    renderProjectDetails(root);
}

function renderProjectDetails(root) {
    const st = projectStats(root);
    const pct = st.total ? Math.round(st.done / st.total * 100) : 0;
    const phases = getChildren(root.id);
    const current = getPhaseOf(getActiveProject());
    const at = current ? phases.indexOf(current) + 1 : 0;
    const other = getActiveRootProjects().find(p => p.id !== root.id);
    const last = lastWorkedLine(root);
    document.getElementById('project-details').innerHTML = `
        <div class="flex items-baseline justify-between gap-3">
            <span class="text-sm font-semibold text-ink truncate">${esc(root.title)}</span>
            <span class="mono text-xs text-muted shrink-0">${st.done} of ${st.total} tasks · ${formatTimeHuman(st.sec)}</span>
        </div>
        <div class="progress-rule mt-2"><div class="progress-fill" style="width:${pct}%"></div></div>
        ${root.goal ? `<p class="text-xs text-ink2 mt-2"><b>${L.goal}:</b> ${esc(root.goal)}</p>` : ''}
        ${at ? `<p class="text-xs text-ink2 mt-1"><b>${L.phase} ${at} of ${phases.length}:</b> ${esc(current.title)}</p>` : ''}
        ${last ? `<p class="text-xs text-ink2 mt-1"><b>Last session:</b> ${last}</p>` : '<p class="text-xs text-muted mt-1">New project</p>'}
        <div class="flex flex-wrap gap-2 mt-3">
            <button class="btn btn-sm" onclick="enterArchitectMode('plan')">Open the plan</button>
            <button class="btn btn-sm" onclick="openProjectSettingsModal('${root.id}')">Project settings</button>
            ${other ? `<button class="btn btn-sm" onclick="switchToProject('${other.id}')"><i data-lucide="arrow-left-right" class="w-3.5 h-3.5"></i> Switch to ${esc(other.title)}</button>` : ''}
        </div>`;
}

function lastWorkedLine(root) {
    const ids = new Set(projectScope(root.id).map(p => p.id));
    const last = (appState.sessionLogs || []).filter(l => l.kind === 'session' && ids.has(l.projectId))
        .reduce((a, l) => (!a || l.endedAt > a.endedAt ? l : a), null);
    return last ? `${formatTimeHuman(last.durationSeconds)} on ${esc(last.taskTitle)}, ${formatRelativeTimeAgo(last.endedAt)}` : '';
}

function changeActiveTaskReadiness(newType) {
    const task = getActiveTask();
    if (!task) return;
    setTaskReadiness(task, newType);
    saveStateLocally();
    renderApp();
}

function setTaskReadiness(task, type) {
    task.readiness = READINESS_IDS.includes(type) ? type : 'slice';
    if (task.readiness === 'spike' && !task.estimatedTime) task.estimatedTime = 20 * 60;
    if (task.readiness === 'boulder' && isPlaying && appState.activeTimerSession.taskId === task.id) pauseTimer({});
}

function setTaskMinutes(task, val) {
    const mins = val === '' ? 0 : parseInt(val, 10);
    if (isNaN(mins) || mins < 0) return;
    task.estimatedTime = Math.min(999, mins) * 60;
    saveStateLocally();
}

function handleActiveTaskEstimateChange(val) {
    const task = getActiveTask();
    if (!task) return;
    setTaskMinutes(task, val);
    updateDials();
}

function renderMicroSteps(task) {
    const steps = task ? task.microSteps || [] : [];
    document.getElementById('steps-summary').textContent = steps.length ? `${steps.filter(s => s.isCompleted).length}/${steps.length}` : '';
    document.getElementById('steps-list').innerHTML = steps.map(s => `
        <div class="step-row ${s.isCompleted ? 'done' : ''}">
            <label><input type="checkbox" class="check" ${s.isCompleted ? 'checked' : ''} onchange="toggleMicroStep('${s.id}')"><span class="truncate">${esc(s.title)}</span></label>
            <button class="btn-icon" style="width:24px;height:24px" onclick="deleteMicroStep('${s.id}')" aria-label="Remove step"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
        </div>`).join('');
}

function afterStepChange(task) {
    saveStateLocally();
    renderMicroSteps(task);
    renderStudioContent();
    safeCreateIcons();
}

function addMicroStep(title) {
    const task = getActiveTask();
    if (!task || !title) return;
    task.microSteps.push({ id: 'ms-' + generateId(), title, isCompleted: false });
    afterStepChange(task);
}

function addCustomMicroStep() {
    const input = document.getElementById('custom-step-input');
    addMicroStep(input.value.trim());
    input.value = '';
}

function toggleMicroStep(stepId) {
    const task = getActiveTask();
    const s = task ? task.microSteps.find(x => x.id === stepId) : null;
    if (!s) return;
    s.isCompleted = !s.isCompleted;
    if (s.isCompleted) playSound('tick');
    afterStepChange(task);
}

function deleteMicroStep(stepId) {
    const task = getActiveTask();
    if (!task) return;
    task.microSteps = task.microSteps.filter(x => x.id !== stepId);
    afterStepChange(task);
}

function handleAddTask() {
    const input = document.getElementById('quick-add-input');
    const title = input.value.trim();
    const p = getActiveProject();
    if (!title || !p) { input.focus(); return; }
    p.tasks.push(makeTask(title));
    input.value = '';
    saveStateLocally();
    renderApp();
    UI.toast(`Added “${title}”`, { tone: 'ok' });
    input.focus();
}

function toggleTaskDone(projectId, taskId) {
    const p = findProject(projectId);
    const task = findTask(projectId, taskId);
    if (!task) return;
    if (!task.isCompleted) {
        logCompletion(task, p);
        markTaskDone(task);
        if (p.activeTaskId === taskId) p.activeTaskId = null;
        playSound('complete');
    } else {
        task.isCompleted = false;
        task.completionDate = null;
    }
    saveStateLocally();
    renderApp();
}

async function deleteTask(projectId, taskId) {
    const p = findProject(projectId);
    const task = findTask(projectId, taskId);
    if (!task) return;
    const ok = await UI.confirmAction({ title: 'Delete this task?', body: `“${task.title}” will be removed. Time you already logged stays in Progress.`, confirmLabel: 'Delete task', tone: 'alert' });
    if (!ok) return;
    if (isPlaying && appState.activeTimerSession.taskId === taskId) pauseTimer({});
    p.tasks = p.tasks.filter(t => t.id !== taskId);
    if (p.activeTaskId === taskId) p.activeTaskId = null;
    saveStateLocally();
    renderApp();
}

// ============================================================================
// 8. SOFT START (welcome tour and "Start here")
// ============================================================================

let welcomeStep = 0;
let startMode = 'project';

function openWelcome() {
    showWelcomeStep(0);
    UI.openModal('welcome-modal');
}

function showWelcomeStep(n) {
    const screens = document.querySelectorAll('[data-welcome]');
    welcomeStep = Math.max(0, Math.min(screens.length - 1, n));
    screens.forEach((el, i) => el.classList.toggle('hidden', i !== welcomeStep));
    document.querySelectorAll('[data-welcome-dot]').forEach((el, i) => el.classList.toggle('is-on', i === welcomeStep));
    document.getElementById('welcome-back').classList.toggle('invisible', welcomeStep === 0);
    const last = welcomeStep === screens.length - 1;
    const empty = allProjects().length === 0;
    document.getElementById('welcome-next').textContent = !last ? 'Next' : empty ? 'Start here' : 'Go to my task';
    document.getElementById('welcome-example').classList.toggle('hidden', !(last && empty));
}

function nextWelcomeStep() {
    if (welcomeStep < document.querySelectorAll('[data-welcome]').length - 1) { showWelcomeStep(welcomeStep + 1); return; }
    closeWelcome();
    enterOperatorMode();
    if (allProjects().length === 0) openStart('project');
}

function closeWelcome() {
    appState.welcomeSeen = true;
    saveStateLocally({ silent: true });
    UI.closeModal('welcome-modal');
}

function loadExampleProject() {
    const sample = createSampleState();
    appState.projects = sample.projects;
    appState.activeProjectId = sample.activeProjectId;
    appState.meta.pristine = true;   // an untouched example never competes with a cloud copy
    closeWelcome();
    enterOperatorMode();
}

// mode: 'project' (project + first task) or 'task' (first task of the current project)
function openStart(mode) {
    startMode = mode;
    const isTask = mode === 'task';
    document.getElementById('start-title').textContent = isTask ? 'Add a task' : 'Start a project';
    document.getElementById('start-project-row').classList.toggle('hidden', isTask);
    document.getElementById('start-project').value = '';
    document.getElementById('start-task').value = '';
    document.getElementById('start-error').classList.add('hidden');
    UI.openModal('start-modal');
    setTimeout(() => document.getElementById(isTask ? 'start-task' : 'start-project').focus(), 40);
}

function submitStart() {
    const title = document.getElementById('start-project').value.trim();
    const taskTitle = document.getElementById('start-task').value.trim();
    const fail = (msg, id) => {
        const err = document.getElementById('start-error');
        err.textContent = msg;
        err.classList.remove('hidden');
        document.getElementById(id).focus();
    };
    if (startMode === 'project' && !title) { fail('Give the project a name.', 'start-project'); return; }
    if (startMode === 'task' && !taskTitle) { fail('Type one small task.', 'start-task'); return; }
    const proj = startMode === 'project' ? createProject(title) : getActiveProject();
    if (!proj) return;
    if (taskTitle) {
        const task = makeTask(taskTitle);
        proj.tasks.push(task);
        proj.activeTaskId = task.id;
    }
    saveStateLocally();
    UI.closeModal('start-modal');
    if (startMode === 'project') {
        TreeScopeEngine.switchProject(proj.id);
        if (proj.isParked) UI.toast(`“${proj.title}” is parked, because you already have two active projects.`, { duration: 5000 });
    }
    if (taskTitle && !proj.isParked) enterOperatorMode();
    else if (startMode === 'project' && currentMode === 'architect') switchView('plan');
    else renderApp();
}

// New projects fill a free active slot, or wait in Parked when both are taken.
function createProject(title) {
    const role = !getHeadlinerProject() ? 'headliner' : (!getCopilotProject() ? 'copilot' : null);
    const proj = makeProject(title, null, { slotRole: role, isParked: !role });
    appState.projects.push(proj);
    if (role) appState.activeProjectId = proj.id;
    return proj;
}

// ============================================================================
// 9. SLICE IT MODAL
// ============================================================================

function openTaskSlicerModal(projectId = null, taskId = null) {
    const p = projectId ? findProject(projectId) : getActiveProject();
    const t = p ? (taskId ? p.tasks.find(x => x.id === taskId) : (p.tasks || []).find(x => x.id === p.activeTaskId)) : null;
    if (!p || !t) { UI.toast('Pick a task first.'); return; }
    activeSlicerTarget = { projectId: p.id, taskId: t.id };
    document.getElementById('slicer-target').textContent = t.title;
    [1, 2, 3, 4].forEach(i => { document.getElementById(`slice-input-${i}`).value = ''; });
    document.getElementById('slicer-error').classList.add('hidden');
    UI.openModal('slicer-modal');
}

function closeTaskSlicerModal() {
    activeSlicerTarget = null;
    UI.closeModal('slicer-modal');
}

function convertSlicerTargetToSpike() {
    if (!activeSlicerTarget) return;
    const t = findTask(activeSlicerTarget.projectId, activeSlicerTarget.taskId);
    if (t) {
        t.readiness = 'spike';
        if (!t.estimatedTime) t.estimatedTime = 20 * 60;
        saveStateLocally();
        UI.toast('Now a 20-minute explore. The only goal is to find out how to begin.', { tone: 'ok' });
    }
    closeTaskSlicerModal();
    renderApp();
}

function confirmTaskSlice() {
    if (!activeSlicerTarget) return;
    const p = findProject(activeSlicerTarget.projectId);
    const parent = p ? p.tasks.find(x => x.id === activeSlicerTarget.taskId) : null;
    if (!p || !parent) { closeTaskSlicerModal(); return; }
    const titles = [1, 2, 3, 4].map(i => document.getElementById(`slice-input-${i}`).value.trim()).filter(Boolean);
    if (titles.length < 2) {
        const err = document.getElementById('slicer-error');
        err.textContent = 'Write at least 2 smaller tasks.';
        err.classList.remove('hidden');
        return;
    }
    if (isPlaying && appState.activeTimerSession.taskId === parent.id) pauseTimer({});
    const root = getRootProject(p);
    const railHasRoom = parent.isOnDeck || (root && getOnDeckTasksForRoot(root.id).length < 3);
    const cuts = titles.map((title, i) => makeTask(title, {
        readiness: 'slice',
        isOnDeck: i === 0 && railHasRoom,
        deadline: parent.deadline || '',
        notes: `Sliced from: ${parent.title}`
    }));
    const idx = p.tasks.findIndex(x => x.id === parent.id);
    p.tasks.splice(idx, 1, ...cuts);
    p.activeTaskId = cuts[0].id;
    appState.activeProjectId = p.id;
    saveStateLocally();
    closeTaskSlicerModal();
    UI.toast(`Split into ${cuts.length} smaller tasks`, { tone: 'ok' });
    renderApp();
}

// ============================================================================
// 10. ACTIVE, PARKED AND FINISHED PROJECTS (two active at most)
// ============================================================================

function projectStats(proj) {
    const tasks = projectScope(proj.id).flatMap(x => x.tasks || []);
    return { total: tasks.length, done: tasks.filter(t => t.isCompleted).length, sec: getCumulativeTime(proj.id) };
}

function roleName(role) { return role === 'headliner' ? L.mainProject : L.sideProject; }

function renderParkedView() {
    const parked = getParkedRootProjects();
    const finished = getCompletedRootProjects();
    document.getElementById('parked-count').textContent = parked.length;
    document.getElementById('finished-count').textContent = finished.length;

    document.getElementById('parked-list').innerHTML = parked.length === 0
        ? `<p class="text-xs text-muted py-3">Nothing parked. Set a project aside from Plan, under More.</p>`
        : parked.map(p => {
            const st = projectStats(p);
            return `
            <div class="row-line">
                <div class="min-w-0">
                    <div class="text-sm font-semibold text-ink truncate">${esc(p.title)}</div>
                    <div class="text-xs text-muted truncate">${st.done} of ${st.total} tasks done${st.sec ? ' · ' + formatTimeHuman(st.sec) : ''}</div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button class="btn btn-sm" onclick="bringBackProject('${p.id}')">Bring back</button>
                    <button class="btn-icon" onclick="deleteProject('${p.id}')" title="Delete project" aria-label="Delete project"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                </div>
            </div>`;
        }).join('');

    document.getElementById('finished-list').innerHTML = finished.length === 0
        ? `<p class="text-xs text-muted py-3">Finished projects will collect here.</p>`
        : finished.map(p => `
            <div class="row-line">
                <div class="min-w-0">
                    <div class="text-sm font-semibold text-ink truncate">${esc(p.title)}</div>
                    <div class="text-xs text-muted">Finished ${getLocalFormattedDate(new Date(p.completedAt))} · ${formatTimeHuman(getCumulativeTime(p.id))}</div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button class="btn btn-sm" onclick="openProjectRetrospective('${p.id}')">Summary</button>
                    <button class="btn btn-ghost btn-sm" onclick="toggleCompleteProject('${p.id}')">Reopen</button>
                </div>
            </div>`).join('');
}

function parkRootProject(rootId) {
    const p = findProject(rootId);
    if (!p) return;
    p.isParked = true;
    p.slotRole = null;
    enforceProjectSlotLimits();
    saveStateLocally();
    UI.toast(`Parked “${p.title}”`);
    TreeScopeEngine.activeProjectId = null;
    renderApp();
}

function swapSlotRoles() {
    const h = getHeadlinerProject();
    const c = getCopilotProject();
    if (!h || !c) return;
    h.slotRole = 'copilot';
    c.slotRole = 'headliner';
    saveStateLocally();
    UI.toast(`“${c.title}” is now the ${L.mainProject}`, { tone: 'ok' });
    renderApp();
}

async function bringBackProject(rootId) {
    const incoming = findProject(rootId);
    if (!incoming) return;
    const h = getHeadlinerProject();
    const c = getCopilotProject();
    if (!h || !c) { applyPromotion(incoming, h ? 'copilot' : 'headliner'); return; }
    const role = await UI.choose({
        label: 'Two projects are already active',
        title: `Which one should “${incoming.title}” replace?`,
        body: 'The one you pick is parked with all its tasks. You can bring it back any time.',
        options: [
            { value: 'copilot', label: c.title, detail: roleName('copilot') },
            { value: 'headliner', label: h.title, detail: roleName('headliner') }
        ],
        cancelLabel: 'Cancel'
    });
    if (!role) return;
    pendingSwap = { incomingId: incoming.id, role, outgoingId: (role === 'headliner' ? h : c).id };
    document.getElementById('swap-title').textContent = `Park “${findProject(pendingSwap.outgoingId).title}”`;
    document.getElementById('swap-breadcrumb').value = '';
    UI.openModal('swap-modal');
}

function confirmSwap() {
    if (!pendingSwap) { UI.closeModal('swap-modal'); return; }
    const { incomingId, outgoingId, role } = pendingSwap;
    pendingSwap = null;
    const incoming = findProject(incomingId);
    const outgoing = findProject(outgoingId);
    const note = document.getElementById('swap-breadcrumb').value.trim();
    if (outgoing) {
        if (note) {
            const list = projectScope(outgoing.id).find(p => findTask(p.id, p.activeTaskId) && !findTask(p.id, p.activeTaskId).isCompleted)
                || projectScope(outgoing.id).find(p => openTasksIn(p).length);
            const task = list ? findTask(list.id, list.activeTaskId) || openTasksIn(list)[0] : null;
            if (task) task.lastParkedContext = { whereStopped: note, next60sAction: '', parkedAt: new Date().toISOString() };
            else outgoing.notes = `${outgoing.notes ? outgoing.notes + '\n' : ''}Where I left off (${getLocalFormattedDate()}): ${note}`;
        }
        outgoing.isParked = true;
        outgoing.slotRole = null;
    }
    UI.closeModal('swap-modal');
    if (incoming) applyPromotion(incoming, role);
}

function cancelSwap() {
    pendingSwap = null;
    UI.closeModal('swap-modal');
}

function applyPromotion(incoming, role) {
    incoming.isParked = false;
    incoming.completedAt = null;
    incoming.slotRole = role;
    appState.activeProjectId = incoming.id;
    enforceProjectSlotLimits();
    saveStateLocally();
    UI.toast(`“${incoming.title}” is active again`, { tone: 'ok' });
    TreeScopeEngine.switchProject(incoming.id);
    if (currentMode === 'architect') switchView('plan'); else renderApp();
}

async function deleteProject(projectId) {
    const proj = findProject(projectId);
    if (!proj) return;
    const st = projectStats(proj);
    const ok = await UI.confirmAction({
        title: `Delete “${proj.title}”?`,
        body: `This removes the project and its ${st.total} task${st.total === 1 ? '' : 's'} from every synced device. Save a backup first if you might want it back.`,
        confirmLabel: 'Delete project',
        tone: 'alert'
    });
    if (!ok) return;
    const ids = new Set(projectScope(projectId).map(d => d.id));
    if (isPlaying && ids.has(appState.activeTimerSession.projectId)) pauseTimer({});
    appState.projects = appState.projects.filter(p => !ids.has(p.id));
    if (ids.has(appState.activeProjectId)) appState.activeProjectId = null;
    TreeScopeEngine.activeProjectId = null;
    enforceProjectSlotLimits();
    saveStateLocally();
    renderApp();
}

// ============================================================================
// 11. PROJECT SETTINGS, SUMMARY & 30-DAY CHECK-IN
// ============================================================================

function openProjectSettingsModal(rootId) {
    const root = findProject(rootId) || getRootProject(getActiveProject());
    if (!root) return;
    document.getElementById('settings-title').value = root.title || '';
    document.getElementById('settings-goal').value = root.goal || '';
    document.getElementById('settings-deadline').value = root.deadline || '';
    document.getElementById('settings-notes').value = root.notes || '';
    document.getElementById('settings-time').textContent = formatTimeCompact(getCumulativeTime(root.id));
    document.getElementById('settings-modal').dataset.rootId = root.id;
    UI.openModal('settings-modal');
}

// Values are only written on an explicit Save, so stale inputs can never overwrite a title.
function closeProjectSettingsModal(save) {
    const modal = document.getElementById('settings-modal');
    const root = findProject(modal.dataset.rootId);
    if (save && root) {
        const title = document.getElementById('settings-title').value.trim();
        if (title) root.title = title;
        root.goal = document.getElementById('settings-goal').value.trim();
        root.deadline = document.getElementById('settings-deadline').value;
        root.notes = document.getElementById('settings-notes').value;
        saveStateLocally();
        UI.toast('Project saved', { tone: 'ok' });
    }
    UI.closeModal('settings-modal');
    renderApp();
}

async function finishProjectFromSettings() {
    const root = findProject(document.getElementById('settings-modal').dataset.rootId);
    if (!root) return;
    closeProjectSettingsModal(true);
    finishProject(root.id);
}

async function finishProject(rootId) {
    const p = findProject(rootId);
    if (!p) return;
    const ok = await UI.confirmAction({ title: `Finish “${p.title}”?`, body: 'It moves to Finished with a short summary. You can reopen it later.', confirmLabel: 'Mark as finished' });
    if (ok) toggleCompleteProject(rootId);
}

function toggleCompleteProject(projectId) {
    const p = findProject(projectId);
    if (!p) return;
    if (!p.completedAt) {
        if (isPlaying && getRootProject(findProject(appState.activeTimerSession.projectId)) === p) pauseTimer({});
        p.completedAt = new Date().toISOString();
        p.slotRole = null;
        p.isParked = false;
        TreeScopeEngine.activeProjectId = null;
        enforceProjectSlotLimits();
        saveStateLocally();
        playSound('complete');
        UI.stamp('FINISHED', p.title);
        renderApp();
        setTimeout(() => openProjectRetrospective(p.id), 900);
    } else {
        p.completedAt = null;
        p.isParked = true;
        enforceProjectSlotLimits();
        saveStateLocally();
        UI.toast(`“${p.title}” is back in Parked`);
        renderApp();
    }
}

function openProjectRetrospective(projectId) {
    const p = findProject(projectId);
    if (!p) return;
    activePostDocProjectId = p.id;
    const rows = [];
    (function collect(proj, depth) {
        (proj.tasks || []).forEach(t => rows.push({ t, track: proj.title }));
        getChildren(proj.id).forEach(c => collect(c, depth + 1));
    })(p, 0);
    const total = getCumulativeTime(p.id);
    const est = rows.reduce((a, r) => a + (r.t.estimatedTime || 0), 0);
    const boxed = rows.filter(r => r.t.estimatedTime > 0);
    const boxedActual = boxed.reduce((a, r) => a + r.t.actualTime, 0);
    const done = rows.filter(r => r.t.isCompleted).length;
    const created = new Date(p.createdAt || Date.now());
    const ended = p.completedAt ? new Date(p.completedAt) : new Date();
    const days = Math.max(1, Math.round((ended - created) / 86400000));

    document.getElementById('asbuilt-title').textContent = p.title;
    document.getElementById('asbuilt-dates').textContent = `${getLocalFormattedDate(created)} → ${getLocalFormattedDate(ended)} · ${days} day${days === 1 ? '' : 's'}${p.goal ? ' · ' + p.goal : ''}`;
    document.getElementById('asbuilt-time').textContent = formatTimeHuman(total);
    document.getElementById('asbuilt-box').textContent = est > 0 ? formatTimeHuman(est) : 'Open';
    document.getElementById('asbuilt-cal').textContent = boxed.length ? Math.round(boxedActual / Math.max(1, boxed.reduce((a, r) => a + r.t.estimatedTime, 0)) * 100) + '%' : '—';
    document.getElementById('asbuilt-cuts').textContent = `${done}/${rows.length}`;
    document.getElementById('asbuilt-breakdown').innerHTML = rows.length === 0
        ? `<p class="p-3 text-xs text-muted">No tasks recorded.</p>`
        : rows.map(r => `
            <div class="history-row">
                <span class="mono text-muted">${r.t.completionDate ? getLocalFormattedDate(new Date(r.t.completionDate)) : 'open'}</span>
                <span class="mono history-dur">${formatTimeHuman(r.t.actualTime)}</span>
                <span class="history-title truncate ${r.t.isCompleted ? '' : 'text-muted'}">${esc(r.t.title)}<span class="text-muted"> · ${esc(r.track)}</span></span>
                ${r.t.isCompleted ? '<span class="mini-stamp">Done</span>' : '<span></span>'}
            </div>`).join('');
    document.getElementById('asbuilt-notes').value = p.retrospectiveNotes || '';
    document.getElementById('asbuilt-reopen').classList.toggle('hidden', !p.completedAt);
    UI.openModal('asbuilt-modal');
}

function closeProjectRetrospectiveModal() {
    const p = findProject(activePostDocProjectId);
    if (p) {
        const notes = document.getElementById('asbuilt-notes').value;
        if (notes !== (p.retrospectiveNotes || '')) { p.retrospectiveNotes = notes; saveStateLocally(); }
    }
    activePostDocProjectId = null;
    UI.closeModal('asbuilt-modal');
}

function reopenPostDocProject() {
    const id = activePostDocProjectId;
    closeProjectRetrospectiveModal();
    if (id) toggleCompleteProject(id);
}

function getSprintCycleInfo() {
    const start = appState.sprintStartDate ? new Date(appState.sprintStartDate) : new Date();
    const elapsedDays = Math.max(1, Math.floor((Date.now() - start.getTime()) / 86400000) + 1);
    const totalDays = appState.sprintCycleDays || 30;
    return { elapsedDays, totalDays, remainingDays: Math.max(0, totalDays - elapsedDays), progressPct: Math.min(100, Math.round(elapsedDays / totalDays * 100)) };
}

function openSprintReviewModal() {
    const info = getSprintCycleInfo();
    document.getElementById('cycle-modal-status').textContent = `Day ${info.elapsedDays} of ${info.totalDays} · ${info.remainingDays} days left`;
    UI.openModal('cycle-modal');
}

function confirmSprintReset() {
    appState.sprintStartDate = new Date().toISOString();
    saveStateLocally();
    UI.closeModal('cycle-modal');
    UI.toast('Fresh 30-day cycle started', { tone: 'ok' });
}

// ============================================================================
// 12. SCRATCH SHEET
// ============================================================================

function openScratchSheet() {
    if (UI.isOpen('scratch-modal')) { UI.closeModal('scratch-modal'); return; }
    renderScratchpadList();
    UI.openModal('scratch-modal');
}

function submitScratchpadItem() {
    const input = document.getElementById('scratch-input');
    const text = input.value.trim();
    if (!text) return;
    const task = getActiveTask();
    appState.scratchpad.unshift({ id: 'sp-' + generateId(), text, createdAt: new Date().toISOString(), relatedTaskId: task ? task.id : null });
    input.value = '';
    saveStateLocally();
    renderScratchpadList();
    renderScratchBadge();
    UI.toast('Saved to the Scratch Sheet');
}

function renderScratchpadList() {
    const list = document.getElementById('scratch-list');
    const items = appState.scratchpad || [];
    list.innerHTML = items.length === 0
        ? `<p class="text-xs text-muted py-4 text-center">Nothing here yet. Your head is clear.</p>`
        : items.map(item => `
            <div class="row-line">
                <div class="min-w-0">
                    <div class="text-sm text-ink">${esc(item.text)}</div>
                    <div class="mono text-[10px] text-muted">${formatRelativeTimeAgo(item.createdAt)}</div>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button class="btn btn-sm" onclick="convertScratchpadToTask('${item.id}')" title="Add to the current project">Make a task</button>
                    <button class="btn-icon" onclick="deleteScratchpadItem('${item.id}')" aria-label="Discard"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
                </div>
            </div>`).join('');
    safeCreateIcons();
}

function renderScratchBadge() {
    const n = (appState.scratchpad || []).length;
    const badge = document.getElementById('scratch-badge');
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.classList.toggle('hidden', n === 0);
}

function convertScratchpadToTask(itemId) {
    const item = appState.scratchpad.find(x => x.id === itemId);
    const p = getActiveProject();
    if (!item) return;
    if (!p) { UI.toast('Start a project first, then turn this into a task.', { tone: 'warn' }); return; }
    const task = makeTask(item.text);
    p.tasks.push(task);
    if (!p.activeTaskId) p.activeTaskId = task.id;
    appState.scratchpad = appState.scratchpad.filter(x => x.id !== itemId);
    saveStateLocally();
    renderScratchpadList();
    renderApp();
    UI.toast(`Added to ${p.title}`, { tone: 'ok' });
}

function deleteScratchpadItem(itemId) {
    appState.scratchpad = appState.scratchpad.filter(x => x.id !== itemId);
    saveStateLocally();
    renderScratchpadList();
    renderScratchBadge();
}

// ============================================================================
// 13. NIGHT STUDIO
// ============================================================================

const STUDIO_ATMOSPHERES = [
    { id: 'rain', name: 'Rainy Drafting Window', desc: 'Slate-blue dusk' },
    { id: 'blueprint', name: 'Late-Night Blueprint Table', desc: 'Cyanotype navy' },
    { id: 'dawn', name: 'Quiet Dawn Studio', desc: 'Warm sepia' }
];

function isNightStudioOpen() {
    return !document.getElementById('night-studio').classList.contains('hidden');
}

function openNightStudio() {
    const studio = document.getElementById('night-studio');
    studio.classList.remove('hidden');
    document.getElementById('studio-drawer').classList.add('hidden');
    applyStudioAtmosphere();
    renderStudioContent();
    renderStudioControls();
    updateStudioClock();
    if (appState.activeTimerSession) appState.activeTimerSession.mode = 'studio';
    safeCreateIcons();
}

function closeNightStudio() {
    document.getElementById('night-studio').classList.add('hidden');
    renderApp();
}

function toggleStudioDrawer() {
    document.getElementById('studio-drawer').classList.toggle('hidden');
    renderStudioControls();
}

function applyStudioAtmosphere() {
    const studio = document.getElementById('night-studio');
    STUDIO_ATMOSPHERES.forEach(a => studio.classList.toggle(`atm-${a.id}`, a.id === appState.studioAtmosphere));
    studio.classList.toggle('glow-on', appState.breathingGlow !== false);
}

function setStudioAtmosphere(id) {
    appState.studioAtmosphere = ATMOSPHERE_IDS.includes(id) ? id : 'rain';
    saveStateLocally();
    applyStudioAtmosphere();
    renderStudioControls();
}

function setBreathingGlow(on) {
    appState.breathingGlow = !!on;
    saveStateLocally();
    applyStudioAtmosphere();
    updateDials();
}

function renderStudioControls() {
    const opts = document.getElementById('studio-atmos-options');
    if (opts) {
        opts.innerHTML = STUDIO_ATMOSPHERES.map(a => `
            <button class="studio-opt ${a.id === appState.studioAtmosphere ? 'is-active' : ''}" onclick="setStudioAtmosphere('${a.id}')">${a.name}<small>${a.desc}</small></button>`).join('');
    }
    const glow = document.getElementById('studio-glow-toggle');
    if (glow) glow.checked = appState.breathingGlow !== false;
}

function renderStudioContent() {
    if (!isNightStudioOpen()) return;
    const task = getActiveTask();
    const proj = getActiveProject();
    document.getElementById('studio-title').textContent = task ? task.title : 'No task yet';
    document.getElementById('studio-track').textContent = proj ? getRootProject(proj).title : '';
    document.getElementById('studio-start').innerHTML = startButtonHTML(task);
    let line = 'Stay with this one task.';
    if (task) {
        const nextStep = (task.microSteps || []).find(s => !s.isCompleted);
        if (nextStep) line = `Next step · ${nextStep.title}`;
        else if (task.notes && task.notes.trim()) line = task.notes.trim().split('\n')[0];
    }
    document.getElementById('studio-step').textContent = line;
}

function updateStudioClock() {
    const el = document.getElementById('studio-clock');
    if (!el) return;
    const d = new Date();
    el.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ============================================================================
// 14. THEMES, CLOUD DRAWER & POPOVERS
// ============================================================================

const AVAILABLE_THEMES = [
    { id: 'vellum', name: 'Day Vellum', desc: 'Drafting paper, graphite ink, blueprint blue', swatch: ['#f6f2e9', '#181c22', '#1d4ed8'] },
    { id: 'blueprint', name: 'Cyanotype Blueprint', desc: 'Deep indigo, chalk ink, cyan rules, brass', swatch: ['#0f1f38', '#f1f5f9', '#38bdf8'] },
    { id: 'night', name: 'Night Studio', desc: 'Warm charcoal mat, parchment ink, tungsten', swatch: ['#141312', '#ebe5dc', '#d97706'] }
];

function setAppTheme(themeId) {
    appState.theme = THEME_IDS.includes(themeId) ? themeId : 'vellum';
    document.documentElement.setAttribute('data-theme', appState.theme);
    saveStateLocally();
    renderThemeOptions();
}

function renderThemeOptions() {
    const box = document.getElementById('theme-options');
    box.innerHTML = AVAILABLE_THEMES.map(t => `
        <button class="choice-option ${t.id === appState.theme ? 'is-recommended' : ''}" style="margin-bottom:0" onclick="setAppTheme('${t.id}')">
            <span class="choice-label">
                <span class="inline-flex" aria-hidden="true">${t.swatch.map((c, i) => `<span style="width:14px;height:14px;background:${c};border:1px solid var(--border-strong);margin-left:${i ? -4 : 0}px;display:inline-block"></span>`).join('')}</span>
                ${t.name}${t.id === appState.theme ? ' <span class="label-mono">Active</span>' : ''}
            </span>
            <span class="choice-detail">${t.desc}</span>
        </button>`).join('');
}

function renderCloudStatus() {
    const box = document.getElementById('cloud-status');
    const dot = document.getElementById('sync-dot');
    if (!box) return;
    const cs = CloudSync;
    dot.className = 'sync-dot ' + (cs.user ? cs.status : '');
    const labels = {
        'signed-out': 'Not signed in. Work saves on this device only.',
        connecting: 'Connecting…',
        synced: 'Synced',
        pending: 'Saving changes to the cloud…',
        offline: 'Offline',
        rules: 'Sync needs setup',
        error: 'Sync paused',
        unavailable: 'Cloud unavailable on this load'
    };
    let html = '';
    if (cs.user) {
        html += `
            <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                    <div class="label-mono">Signed in</div>
                    <div class="text-sm text-ink truncate" title="${esc(cs.user.email || '')}">${esc(cs.user.email || 'Google account')}</div>
                </div>
                <button class="btn btn-ghost btn-sm" onclick="signOutUser()">Sign out</button>
            </div>
            <div class="recessed px-3 py-2 text-xs">
                <div class="flex items-center justify-between gap-2"><span class="text-ink font-semibold">${labels[cs.status] || cs.status}</span><span class="mono text-muted">${cs.lastSyncedAt ? formatRelativeTimeAgo(cs.lastSyncedAt) : ''}</span></div>
                ${cs.statusDetail ? `<p class="text-muted mt-1">${esc(cs.statusDetail)}</p>` : ''}
            </div>
            <button class="btn btn-sm w-full" onclick="manualCloudSync()"><i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i> Sync now</button>`;
    } else {
        html += `
            <p class="text-xs text-ink2">${esc(cs.status === 'unavailable' ? cs.statusDetail : labels['signed-out'])}</p>
            <button class="btn btn-ink btn-sm w-full" onclick="signInWithGoogle()" ${cs.available ? '' : 'disabled'}><i data-lucide="log-in" class="w-3.5 h-3.5"></i> Sign in with Google to sync devices</button>
            <p class="text-[11px] text-muted">Private to your account: laptop, phone and desktop share one workspace.</p>`;
    }
    box.innerHTML = html;
    const fp = getStorageFootprint();
    document.getElementById('storage-footprint').textContent = `${fp.kb} KB · ${fp.pctOfLocal}% of ~5 MB`;
    document.getElementById('storage-footprint-bar').style.width = Math.max(1, fp.pctOfLocal) + '%';
    safeCreateIcons();
}

function onPopoverOpen(id) {
    if (id === 'theme-popover') renderThemeOptions();
    if (id === 'cloud-popover') renderCloudStatus();
    if (id === 'audio-popover') renderAudioControls();
    if (id === 'plan-more') PlanView.renderMore();
}

// ============================================================================
// 15. KEYBOARD SHORTCUTS
// ============================================================================

window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (UI.closeTopmost()) { e.preventDefault(); return; }
        if (UI.closePopovers()) { e.preventDefault(); return; }
        const drawer = document.getElementById('studio-drawer');
        if (isNightStudioOpen() && !drawer.classList.contains('hidden')) { drawer.classList.add('hidden'); return; }
        if (isNightStudioOpen()) { closeNightStudio(); return; }
        if (typeof TreeScopeEngine !== 'undefined' && TreeScopeEngine.isFullscreen) { TreeScopeEngine.toggleFullscreen(); return; }
        if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
        return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.code === 'KeyS') { e.preventDefault(); openScratchSheet(); return; }
        if (e.code === 'Digit1') { e.preventDefault(); UI.closePopovers(); enterOperatorMode(); return; }
        if (e.code === 'Digit2') { e.preventDefault(); UI.closePopovers(); enterArchitectMode(); return; }
    }
    if ((e.code === 'Space' || e.key === ' ') && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey) {
        if (isTypingTarget(e.target) || UI.topModal()) return;
        if (!document.getElementById('pace-overlay').classList.contains('hidden')) return;
        if (currentMode === 'operator' || isNightStudioOpen()) {
            e.preventDefault();
            toggleTimer();
        }
    }
});

function bindEnter(id, fn) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); fn(); } });
}

// ============================================================================
// 16. MASTER RENDER & STARTUP
// ============================================================================

// Keeps the Operator pointed at an active project and an open task.
function ensureCurrentTask() {
    if (isPlaying) return;
    const root = getActiveRoot() || getHeadlinerProject() || getCopilotProject();
    if (!root) return;
    const list = resolveCurrentList(root);
    const current = findTask(list.id, list.activeTaskId);
    if (!current || current.isCompleted) {
        const open = openTasksIn(list);
        list.activeTaskId = (open.find(t => t.isOnDeck) || open[0] || {}).id || null;
    }
}

function renderApp() {
    enforceProjectSlotLimits();
    ensureCurrentTask();
    document.documentElement.setAttribute('data-theme', appState.theme);
    if (currentMode === 'operator') {
        renderOperator();
    } else {
        renderArchitectView();
    }
    renderStudioContent();
    renderScratchBadge();
    renderCloudStatus();
    updateDials();
    safeCreateIcons();
}

window.addEventListener('DOMContentLoaded', () => {
    applyLabels();
    document.querySelectorAll('[data-dial-svg]').forEach(buildDialSVG);
    document.documentElement.setAttribute('data-theme', appState.theme);
    document.getElementById('title-block-date').textContent = new Date().toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

    bindEnter('quick-add-input', handleAddTask);
    bindEnter('custom-step-input', addCustomMicroStep);
    bindEnter('scratch-input', submitScratchpadItem);
    bindEnter('board-add-phase-input', () => TreeScopeEngine.addPhaseFromBar());
    bindEnter('start-project', () => document.getElementById('start-task').focus());
    bindEnter('start-task', submitStart);
    bindEnter('anchor-stopped', () => document.getElementById('anchor-next').focus());
    bindEnter('anchor-next', confirmAnchor);
    bindEnter('swap-breadcrumb', confirmSwap);
    [1, 2, 3, 4].forEach(i => bindEnter(`slice-input-${i}`, () => {
        const next = document.getElementById(`slice-input-${i + 1}`);
        if (next && !next.value) next.focus(); else confirmTaskSlice();
    }));
    bindEnter('settings-title', () => closeProjectSettingsModal(true));
    bindEnter('settings-goal', () => closeProjectSettingsModal(true));

    let notesTimer = null;
    document.getElementById('spec-notes').addEventListener('input', (e) => {
        const t = getActiveTask();
        if (!t) return;
        t.notes = e.target.value;
        clearTimeout(notesTimer);
        notesTimer = setTimeout(() => saveStateLocally(), 500);
    });
    document.getElementById('spec-date').addEventListener('change', (e) => {
        const t = getActiveTask();
        if (!t) return;
        t.deadline = e.target.value;
        saveStateLocally();
    });

    if (appState.meta && appState.meta._justMigrated) {
        delete appState.meta._justMigrated;
        saveStateLocally({ silent: true });
        setTimeout(() => UI.toast('Your FocusFlow workspace moved into Sectioncut Tally. The original copy is untouched.', { tone: 'ok', duration: 6500 }), 400);
    }

    recoverTimerSession();
    renderAudioControls();
    CloudSync.init();
    enterOperatorMode();
    if (!appState.welcomeSeen) openWelcome();

    setInterval(() => {
        updateStudioClock();
        if (currentMode === 'operator' && !isPlaying) { renderLeftOff(); renderToday(); safeCreateIcons(); }
    }, 60000);
});
