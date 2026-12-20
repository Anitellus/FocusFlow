// ============================================================================
// Sectioncut Tally | Operator Engine, Night Studio & Shell Router (js/app.js)
// ============================================================================

let isPlaying = false;
let timerInterval = null;
let heartbeatCounter = 0;
let currentMode = 'operator';   // 'operator' | 'architect'
let currentView = 'focus';      // 'focus' | 'board' | 'vault' | 'horizons' | 'ledger'
let activeSlicerTarget = null;  // { projectId, taskId }
let pendingSwap = null;         // { incomingId, role, outgoingId }
let activePostDocProjectId = null;
let breakInterval = null;
let hiddenAt = null;
let hiddenTimeout = null;
let specDrawerState = { taskId: null, open: false };
let lastPausedTaskRef = null;   // { projectId, taskId } for the anchor modal

const AWAY_AUTOPAUSE_MS = 15 * 60 * 1000;
const PACE_BOUNDARY_SEC = 90 * 60;
const MAX_SESSION_SEC = 4 * 3600;
const READINESS_LABEL = { slice: '⚡ Ready Cut', spike: '🔍 20m Spike', boulder: '🐘 Boulder' };

const LEGACY_VIEW_MAP = { map: 'board', calendar: 'horizons', progress: 'ledger', analytics: 'ledger', focus: 'focus' };

// ============================================================================
// 1. SMALL HELPERS
// ============================================================================

function getActiveTask() {
    const p = getActiveProject();
    return p ? (p.tasks || []).find(t => t.id === p.activeTaskId) || null : null;
}

function readinessTagHTML(task, short = false) {
    const r = getTaskReadiness(task);
    const text = short ? { slice: '⚡ Ready', spike: '🔍 Spike', boulder: '🐘 Boulder' }[r] : READINESS_LABEL[r];
    return `<span class="tag tag-${r}">${text}</span>`;
}

function formatDurationPrecise(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m ${String(s).padStart(2, '0')}s`;
}

function phaseIndexLabel(i) { return String(i + 1).padStart(2, '0'); }

function trackPathLabel(leaf) {
    if (!leaf) return '';
    const root = getRootProject(leaf);
    if (!root || leaf.id === root.id) return 'Single track';
    const phase = getPhaseOf(leaf);
    if (phase && phase.id !== leaf.id) return `${phase.title} › ${leaf.title}`;
    return leaf.title;
}

function isTypingTarget(el) {
    if (!el || el === document.body) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || el.isContentEditable;
}

// ============================================================================
// 2. MODE ROUTER (OPERATOR vs. ARCHITECT)
// ============================================================================

function enterOperatorMode() {
    if (typeof TreeScopeEngine !== 'undefined' && TreeScopeEngine.isFullscreen) TreeScopeEngine.toggleFullscreen();
    currentMode = 'operator';
    currentView = 'focus';
    document.getElementById('view-operator').classList.remove('hidden');
    document.getElementById('view-architect').classList.add('hidden');
    document.getElementById('mode-btn-operator').classList.add('is-active');
    document.getElementById('mode-btn-architect').classList.remove('is-active');
    renderApp();
}

function enterArchitectMode(subView) {
    if (isPlaying) {
        const sec = pauseTimer({});
        UI.toast(`Clock paused for planning · ${formatDurationPrecise(sec)} logged`);
    }
    if (isNightStudioOpen()) closeNightStudio();
    currentMode = 'architect';
    document.getElementById('view-operator').classList.add('hidden');
    document.getElementById('view-architect').classList.remove('hidden');
    document.getElementById('mode-btn-operator').classList.remove('is-active');
    document.getElementById('mode-btn-architect').classList.add('is-active');
    const target = LEGACY_VIEW_MAP[subView] || subView;
    switchView(!target || target === 'focus' ? (currentView !== 'focus' ? currentView : 'board') : target);
}

function switchView(viewName) {
    viewName = LEGACY_VIEW_MAP[viewName] || viewName;
    if (viewName === 'focus') { enterOperatorMode(); return; }
    if (currentMode !== 'architect') { enterArchitectMode(viewName); return; }
    currentView = viewName;
    ['board', 'vault', 'horizons', 'ledger'].forEach(key => {
        const el = document.getElementById(`view-${key}-container`);
        if (el) el.classList.toggle('hidden', key !== viewName);
        const tab = document.getElementById(`arch-tab-${key}`);
        if (tab) tab.classList.toggle('is-active', key === viewName);
    });
    renderArchitectView();
}

function renderArchitectView() {
    if (currentView === 'board') {
        const root = getRootProject(getActiveProject());
        if (root && !TreeScopeEngine.activeProjectId) TreeScopeEngine.activeProjectId = root.id;
        TreeScopeEngine.render();
    } else if (currentView === 'vault') {
        renderProjectVault();
    } else if (currentView === 'horizons') {
        renderCalendarView();
    } else if (currentView === 'ledger') {
        Ledger.render();
    }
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

    let state = 'Ready on the bench';
    if (!task) state = 'Pick a cut below';
    else if (task.isCompleted) state = 'Tallied';
    else if (isPlaying) state = over ? `Bonus flow +${Math.floor((actual - est) / 60)}m` : 'In flow';
    else if (r === 'boulder') state = 'Slice before starting';
    else if (actual > 0) state = 'Paused · ready to resume';

    let box = 'Open flow';
    if (task && r === 'boulder') box = 'Click to slice';
    else if (est > 0) box = `${Math.round(est / 60)}m box`;

    document.querySelectorAll('.dial').forEach(dial => {
        dial.classList.toggle('is-running', isPlaying);
        dial.classList.toggle('is-over', over);
        dial.classList.toggle('glow-on', appState.breathingGlow !== false && !appState.reduceMotion);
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

    const gpsTime = document.getElementById('gps-time');
    const root = getRootProject(getActiveProject());
    if (gpsTime && root) gpsTime.textContent = formatTimeCompact(getCumulativeTime(root.id));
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
        const input = document.getElementById('quick-add-input');
        if (input) input.focus();
        UI.toast('Pick a cut from the track or add one first.');
        return;
    }
    // Anti-paralysis guardrail: Boulders are sliced before the clock starts.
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
    if (appState.continuousFocusSeconds >= PACE_BOUNDARY_SEC) {
        pauseTimer({});
        triggerCompulsoryBreak();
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
            taskTitle: task ? task.title : ((appState.liveSession && appState.liveSession.taskTitle) || 'Bench session'),
            projectId: s.projectId,
            projectTitle: proj ? proj.title : 'Track',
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

    if (askAnchor && task && !completed) {
        lastPausedTaskRef = { projectId: s.projectId, taskId: s.taskId };
        document.getElementById('anchor-paused-time').textContent = formatDurationPrecise(elapsed);
        document.getElementById('anchor-stopped').value = '';
        document.getElementById('anchor-next').value = '';
        UI.openModal('anchor-modal');
    }
    return elapsed;
}

// Used when the running cut disappears (import, remote delete) or external state changes.
function stopTimerForExternalChange() {
    if (!isPlaying && !appState.activeTimerSession) return;
    if (!isPlaying) { appState.activeTimerSession = null; return; }
    pauseTimer({});
}

function confirmAnchor() {
    const ref = lastPausedTaskRef;
    const task = ref ? findTask(ref.projectId, ref.taskId) : null;
    if (task) {
        const stopped = document.getElementById('anchor-stopped').value.trim();
        const next = document.getElementById('anchor-next').value.trim();
        task.lastParkedContext = {
            whereStopped: stopped || 'Mid-cut pause',
            next60sAction: next || `Continue “${task.title}”`,
            parkedAt: new Date().toISOString()
        };
        saveStateLocally();
    }
    lastPausedTaskRef = null;
    UI.closeModal('anchor-modal');
    renderApp();
    UI.toast('Anchor set', { tone: 'ok' });
}

function skipAnchor() {
    lastPausedTaskRef = null;
    UI.closeModal('anchor-modal');
}

function executeLaunchpadResume() {
    const task = getActiveTask();
    if (task) task.lastParkedContext = null;
    saveStateLocally();
    if (!isPlaying) toggleTimer(); else renderApp();
}

function dismissLaunchpad() {
    const task = getActiveTask();
    if (task) { task.lastParkedContext = null; saveStateLocally(); }
    renderApp();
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
        UI.toast('Clock resumed after reload', { tone: 'ok' });
    } else {
        // The page was closed for a while: credit time up to the last heartbeat plus the
        // same 15-minute away allowance the live timer uses, then close the session.
        isPlaying = true;
        const sec = pauseTimer({ endAt: Math.min(Date.now(), lastBeat + AWAY_AUTOPAUSE_MS) });
        UI.toast(`Recovered ${formatDurationPrecise(sec)} from an interrupted session`, { tone: 'ok', duration: 5000 });
    }
}

document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        if (isPlaying) {
            hiddenAt = Date.now();
            if (appState.activeTimerSession) { appState.activeTimerSession.lastBeat = Date.now(); saveStateLocally({ silent: true }); }
            clearTimeout(hiddenTimeout);
            hiddenTimeout = setTimeout(() => {
                if (isPlaying && document.hidden) pauseTimer({ endAt: hiddenAt + AWAY_AUTOPAUSE_MS });
            }, AWAY_AUTOPAUSE_MS);
        }
    } else {
        clearTimeout(hiddenTimeout);
        if (isPlaying && hiddenAt && Date.now() - hiddenAt > AWAY_AUTOPAUSE_MS) {
            const sec = pauseTimer({ endAt: hiddenAt + AWAY_AUTOPAUSE_MS });
            UI.toast(`Paused after 15 minutes away · ${formatDurationPrecise(sec)} logged`, { duration: 5000 });
        } else if (!isPlaying && hiddenAt) {
            // The background timeout already paused it.
        }
        hiddenAt = null;
        if (isPlaying) updateDials();
    }
});

window.addEventListener('pagehide', () => {
    if (isPlaying && appState.activeTimerSession) {
        applyElapsed();
        appState.activeTimerSession.lastBeat = Date.now();
        saveStateLocally({ silent: true });
    }
});

// --- 90-minute pace boundary ---
function triggerCompulsoryBreak() {
    const overlay = document.getElementById('pace-overlay');
    const display = document.getElementById('pace-countdown');
    const btn = document.getElementById('pace-dismiss');
    overlay.classList.remove('hidden');
    let remaining = 180;
    btn.disabled = true;
    btn.textContent = 'Resetting…';
    display.textContent = '03:00';
    clearInterval(breakInterval);
    breakInterval = setInterval(() => {
        remaining--;
        display.textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
        if (remaining <= 0) {
            clearInterval(breakInterval);
            btn.disabled = false;
            btn.textContent = 'Back to the bench';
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
        UI.toast('No open cut on the dial.');
        return;
    }
    if (isPlaying) {
        pauseTimer({ completed: true });
    } else {
        logCompletion(task, proj);
    }
    markTaskDone(task);
    playSound('complete');
    UI.stamp(`TALLIED // ${formatDurationPrecise(task.actualTime)}`, task.title);
    advanceToNextCut(proj, task);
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

function advanceToNextCut(proj, doneTask) {
    const root = getRootProject(proj);
    const rail = root ? getOnDeckTasksForRoot(root.id).filter(e => e.task.id !== doneTask.id) : [];
    if (rail.length > 0) {
        appState.activeProjectId = rail[0].project.id;
        rail[0].project.activeTaskId = rail[0].task.id;
        return;
    }
    const nextLocal = (proj.tasks || []).find(t => !t.isCompleted);
    if (nextLocal) { proj.activeTaskId = nextLocal.id; return; }
    proj.activeTaskId = null;
}

// ============================================================================
// 6. SHEET GPS CARD (Band A: Horizon, Band B: Anchor, Band C: Front Rail)
// ============================================================================

function resolveCurrentLeaf(root) {
    const activeProj = getActiveProject();
    const leaves = getLeafProjects(root.id);
    if (activeProj && getRootProject(activeProj) === root && !hasSubProjects(activeProj.id)) return activeProj;
    const phase = findProject(root.activePhaseId);
    const phaseLeaves = phase ? leaves.filter(l => l.id === phase.id || getPhaseOf(l) === phase) : [];
    const pick = phaseLeaves.find(l => (l.tasks || []).some(t => !t.isCompleted)) || phaseLeaves[0]
        || leaves.find(l => (l.tasks || []).some(t => !t.isCompleted)) || leaves[0] || root;
    appState.activeProjectId = pick.id;
    return pick;
}

function renderStudioGPS() {
    const activeProj = getActiveProject();
    const root = getRootProject(activeProj);
    const card = document.getElementById('gps-card');
    if (!root || root.isParked || root.completedAt) {
        document.getElementById('gps-title').textContent = 'No sheet on the bench';
        document.getElementById('gps-goal').textContent = 'Create or promote a sheet in the Flat File Vault.';
        document.getElementById('gps-slot-row').innerHTML = `<button class="btn btn-sm" onclick="enterArchitectMode('vault')">Open the Vault</button>`;
        document.getElementById('gps-phase-rail').innerHTML = '';
        document.getElementById('gps-track-chips').innerHTML = '';
        document.getElementById('gps-anchor').innerHTML = '';
        document.getElementById('front-rail').innerHTML = '';
        return;
    }
    card.classList.remove('hidden');
    const leaf = resolveCurrentLeaf(root);

    // Slot badge + 1-click toggle to the other active sheet
    const headliner = getHeadlinerProject();
    const copilot = getCopilotProject();
    const isHead = root.slotRole === 'headliner';
    const other = isHead ? copilot : headliner;
    document.getElementById('gps-slot-row').innerHTML = `
        <span class="slot-badge ${isHead ? '' : 'copilot'}">${isHead ? 'Headliner Sheet' : 'Co-Pilot Sheet'}</span>
        ${other ? `<button class="swap-pill" onclick="switchActiveRootSlot('${other.id}')" title="Switch to ${esc(other.title)}">⇄ ${isHead ? 'Co-Pilot' : 'Headliner'}: ${esc(other.title)}</button>` : ''}
        ${root.deadline ? `<span class="mono text-xs text-muted">Target ${esc(root.deadline)}</span>` : ''}`;

    document.getElementById('gps-title').textContent = root.title;
    document.getElementById('gps-goal').textContent = root.goal || 'Set a North Star with the gear button.';
    document.getElementById('gps-time').textContent = formatTimeCompact(getCumulativeTime(root.id));

    const allTasks = [root, ...getAllDescendants(root.id)].flatMap(p => p.tasks || []);
    const done = allTasks.filter(t => t.isCompleted).length;
    const pct = allTasks.length ? Math.round((done / allTasks.length) * 100) : 0;
    document.getElementById('gps-pct').textContent = `${pct}% · ${done}/${allTasks.length} cuts`;
    document.getElementById('gps-bar').style.width = pct + '%';
    document.getElementById('gps-track-label').textContent = `Active track: ${trackPathLabel(leaf)}`;

    // Phase rail
    const phases = getChildren(root.id);
    const currentPhase = getPhaseOf(leaf);
    const rail = document.getElementById('gps-phase-rail');
    if (phases.length === 0) {
        rail.innerHTML = `<span class="text-xs text-muted">Single-track sheet. Add phases on the Sectioncut Board when it grows.</span>`;
    } else {
        rail.innerHTML = phases.map((ph, i) => {
            const phTasks = [ph, ...getAllDescendants(ph.id)].flatMap(p => p.tasks || []);
            const isDone = !!ph.completedAt || (phTasks.length > 0 && phTasks.every(t => t.isCompleted));
            const isCurrent = currentPhase && currentPhase.id === ph.id;
            const cls = isCurrent ? 'current' : (isDone ? 'done' : 'upcoming');
            const mark = isCurrent ? '●' : (isDone ? '✓' : '');
            return `${i > 0 ? '<span class="phase-link"></span>' : ''}<button class="phase-node ${cls}" onclick="selectPhase('${ph.id}')" title="${esc(ph.title)}"><span>${phaseIndexLabel(i)}</span><span>${esc(ph.title)} ${mark}</span></button>`;
        }).join('');
    }

    // Track chips within the current phase
    const chips = document.getElementById('gps-track-chips');
    const phaseLeaves = currentPhase ? getLeafProjects(currentPhase.id).filter(l => l.id !== currentPhase.id) : [];
    chips.innerHTML = phaseLeaves.length > 1 ? phaseLeaves.map(l => {
        const left = (l.tasks || []).filter(t => !t.isCompleted).length;
        return `<button class="track-chip ${l.id === leaf.id ? 'is-active' : ''}" onclick="selectProject('${l.id}')">${esc(l.title)} <span class="mono">${left}</span></button>`;
    }).join('') : '';

    renderAnchor(root);
    renderFrontRail(root.id);
}

function renderAnchor(root) {
    const mount = document.getElementById('gps-anchor');
    if (!mount) return;
    root = root || getRootProject(getActiveProject());
    if (!root) { mount.innerHTML = ''; return; }
    let html = '';

    const live = appState.liveSession;
    if (live && live.deviceId !== DEVICE_ID && Date.now() - live.startedAt < MAX_SESSION_SEC * 1000) {
        const since = new Date(live.startedAt);
        html += `<div class="live-elsewhere"><span class="pulse-dot"></span>In flow on your ${esc(live.deviceLabel || 'other device')} since ${String(since.getHours()).padStart(2, '0')}:${String(since.getMinutes()).padStart(2, '0')}: “${esc(live.taskTitle)}”</div>`;
    }

    const task = getActiveTask();
    if (task && task.lastParkedContext && !task.isCompleted) {
        const ctx = task.lastParkedContext;
        html += `
            <div class="anchor-strip">
                <div class="min-w-0 space-y-1">
                    <div class="anchor-kv truncate"><b>Stopped at</b>${esc(ctx.whereStopped)}</div>
                    <div class="anchor-kv truncate"><b>Next 60s</b>${esc(ctx.next60sAction)}</div>
                    ${ctx.parkedAt ? `<div class="mono text-[10px] text-muted">Left ${formatRelativeTimeAgo(ctx.parkedAt)}</div>` : ''}
                </div>
                <div class="flex items-center gap-2 shrink-0">
                    <button class="btn btn-ghost btn-sm" onclick="dismissLaunchpad()">Clear</button>
                    <button class="btn btn-ink" onclick="executeLaunchpadResume()"><i data-lucide="play" class="w-3.5 h-3.5"></i> Resume Spark</button>
                </div>
            </div>`;
        mount.innerHTML = html;
        return;
    }

    const scope = new Set([root.id, ...getAllDescendants(root.id).map(d => d.id)]);
    const logs = (appState.sessionLogs || []).filter(l => scope.has(l.projectId)).sort((a, b) => new Date(b.endedAt) - new Date(a.endedAt));
    const lastSession = logs.find(l => l.kind === 'session');
    const lastEntry = logs[0];
    if (lastSession) {
        const completedAfter = logs.find(l => l.taskId === lastSession.taskId && (l.completedTask || l.kind === 'complete'));
        const verb = completedAfter ? `Completed “${esc(lastSession.taskTitle)}”` : `Worked on “${esc(lastSession.taskTitle)}”`;
        html += `<div class="anchor-kv"><b>Last session</b>${formatRelativeTimeAgo(lastSession.endedAt)}: <span class="mono">${formatTimeHuman(lastSession.durationSeconds)}</span> on ${esc(lastSession.projectTitle)} — ${verb}</div>`;
        if (lastEntry && lastEntry !== lastSession && lastEntry.kind === 'complete' && lastEntry.taskId !== lastSession.taskId) {
            html += `<div class="anchor-kv mt-1"><b>Last tally</b>${formatRelativeTimeAgo(lastEntry.endedAt)}: “${esc(lastEntry.taskTitle)}”</div>`;
        }
    } else if (lastEntry) {
        html += `<div class="anchor-kv"><b>Last tally</b>${formatRelativeTimeAgo(lastEntry.endedAt)}: Completed “${esc(lastEntry.taskTitle)}” on ${esc(lastEntry.projectTitle)}</div>`;
    } else {
        html += `<div class="anchor-kv"><b>Fresh sheet</b>Pick one small cut on the Front Rail and press the dial when ready.</div>`;
    }
    mount.innerHTML = html;
}

function renderFrontRail(rootId) {
    const list = document.getElementById('front-rail');
    const onDeck = getOnDeckTasksForRoot(rootId);
    document.getElementById('rail-count').textContent = `${onDeck.length}/3`;
    const active = getActiveTask();
    let html = '';
    for (let i = 0; i < 3; i++) {
        const e = onDeck[i];
        if (e) {
            const isCurrent = active && active.id === e.task.id;
            html += `
                <div class="rail-card ${isCurrent ? 'is-active' : ''}" role="button" tabindex="0" onclick="activateOnDeckSlice('${e.project.id}', '${e.task.id}')" onkeydown="if(event.key==='Enter'){activateOnDeckSlice('${e.project.id}', '${e.task.id}')}">
                    <button class="rail-unpin" onclick="toggleTaskOnDeck('${e.project.id}', '${e.task.id}', event)" title="Unpin from the Front Rail" aria-label="Unpin">★</button>
                    <span class="rail-index">${isCurrent ? '● ON THE DIAL' : 'CUT ' + phaseIndexLabel(i)}</span>
                    <span class="rail-title">${esc(e.task.title)}</span>
                    <span class="flex items-center gap-2 min-w-0">${readinessTagHTML(e.task, true)}<span class="rail-meta">${esc(e.project.title)}</span></span>
                </div>`;
        } else {
            html += `
                <button class="rail-card rail-empty" onclick="enterArchitectMode('board')">
                    <span class="rail-index">SLOT ${phaseIndexLabel(i)}</span>
                    <span class="text-xs">Pin a cut with ★ on the board or track</span>
                </button>`;
        }
    }
    list.innerHTML = html;
}

function activateOnDeckSlice(projectId, taskId) {
    const p = findProject(projectId);
    if (!p) return;
    if (isPlaying && !(appState.activeTimerSession.taskId === taskId)) pauseTimer({});
    appState.activeProjectId = projectId;
    p.activeTaskId = taskId;
    const root = getRootProject(p);
    const phase = getPhaseOf(p);
    if (root && phase) root.activePhaseId = phase.id;
    saveStateLocally();
    renderApp();
}

function toggleTaskOnDeck(projectId, taskId, e) {
    if (e) e.stopPropagation();
    const p = findProject(projectId);
    const t = p ? (p.tasks || []).find(x => x.id === taskId) : null;
    if (!t) return;
    if (t.isOnDeck) {
        t.isOnDeck = false;
    } else {
        const root = getRootProject(p);
        if (root && getOnDeckTasksForRoot(root.id).length >= 3) {
            UI.toast('The Front Rail holds 3 cuts. Tally or unpin one first.', { tone: 'warn' });
            return;
        }
        t.isOnDeck = true;
    }
    saveStateLocally();
    renderApp();
}

function switchActiveRootSlot(rootId) {
    if (isPlaying) pauseTimer({});
    const root = findProject(rootId);
    if (!root) return;
    const leaves = getLeafProjects(rootId);
    const phase = findProject(root.activePhaseId);
    const target = (phase && leaves.find(l => l.id === phase.id || getPhaseOf(l) === phase)) || leaves.find(l => l.activeTaskId) || leaves[0] || root;
    appState.activeProjectId = target.id;
    saveStateLocally();
    renderApp();
}

function selectPhase(phaseId) {
    const phase = findProject(phaseId);
    if (!phase) return;
    const leaves = getLeafProjects(phaseId);
    const target = leaves.find(l => (l.tasks || []).some(t => !t.isCompleted)) || leaves[0] || phase;
    selectProject(target.id);
}

function selectProject(projectId) {
    const proj = findProject(projectId);
    if (!proj) return;
    if (isPlaying && appState.activeTimerSession.projectId !== projectId) pauseTimer({});
    appState.activeProjectId = projectId;
    const root = getRootProject(proj);
    const phase = getPhaseOf(proj);
    if (root && phase) root.activePhaseId = phase.id;
    if (!proj.activeTaskId) {
        const next = (proj.tasks || []).find(t => !t.isCompleted);
        proj.activeTaskId = next ? next.id : null;
    }
    saveStateLocally();
    renderApp();
}

// ============================================================================
// 7. ACTIVE DRAFTING STAGE
// ============================================================================

function renderStage() {
    const task = getActiveTask();
    const proj = getActiveProject();
    const tag = document.getElementById('stage-tag');
    const title = document.getElementById('stage-title');
    const trackLbl = document.getElementById('stage-track');
    const sliceBtn = document.getElementById('btn-slice');
    const tallyBtn = document.getElementById('btn-tally');

    if (task) {
        const r = getTaskReadiness(task);
        tag.className = `tag tag-${r}`;
        tag.textContent = READINESS_LABEL[r];
        title.textContent = task.title;
        trackLbl.textContent = trackPathLabel(proj);
    } else {
        tag.className = 'tag tag-quiet';
        tag.textContent = 'No cut';
        title.textContent = 'Pick or add a cut below to start';
        trackLbl.textContent = proj ? trackPathLabel(proj) : '';
    }
    sliceBtn.disabled = !task || task.isCompleted;
    tallyBtn.disabled = !task || task.isCompleted;

    // Spec drawer: hidden by default unless the cut has saved notes.
    if (specDrawerState.taskId !== (task ? task.id : null)) {
        specDrawerState = { taskId: task ? task.id : null, open: !!(task && task.notes && task.notes.trim()) };
    }
    applySpecDrawer();
    const notes = document.getElementById('spec-notes');
    const readiness = document.getElementById('spec-readiness');
    const box = document.getElementById('spec-box');
    const date = document.getElementById('spec-date');
    [notes, readiness, box, date].forEach(el => { el.disabled = !task || task.isCompleted; });
    if (task) {
        if (document.activeElement !== notes) notes.value = task.notes || '';
        readiness.value = getTaskReadiness(task);
        if (document.activeElement !== box) box.value = task.estimatedTime > 0 ? Math.round(task.estimatedTime / 60) : '';
        if (document.activeElement !== date) date.value = task.deadline || '';
    } else {
        notes.value = ''; box.value = ''; date.value = '';
    }

    renderMicroSteps(task);
    updateDials();
}

function toggleSpecDrawer() {
    specDrawerState.open = !specDrawerState.open;
    applySpecDrawer();
}

function applySpecDrawer() {
    document.getElementById('spec-drawer').classList.toggle('hidden', !specDrawerState.open);
    document.getElementById('spec-toggle').setAttribute('aria-expanded', String(specDrawerState.open));
}

function changeActiveTaskReadiness(newType) {
    const task = getActiveTask();
    if (!task) return;
    task.readiness = READINESS_IDS.includes(newType) ? newType : 'slice';
    if (task.readiness === 'spike' && !task.estimatedTime) task.estimatedTime = 20 * 60;
    if (task.readiness === 'boulder' && isPlaying && appState.activeTimerSession.taskId === task.id) pauseTimer({});
    saveStateLocally();
    renderApp();
}

function handleActiveTaskEstimateChange(val) {
    const task = getActiveTask();
    if (!task || task.isCompleted) return;
    const mins = val === '' ? 0 : parseInt(val, 10);
    if (isNaN(mins) || mins < 0) return;
    task.estimatedTime = Math.min(999, mins) * 60;
    saveStateLocally();
    updateDials();
}

function renderMicroSteps(task) {
    const list = document.getElementById('steps-list');
    const summary = document.getElementById('steps-summary');
    if (!task) { list.innerHTML = ''; summary.textContent = '0/0'; return; }
    const steps = task.microSteps || [];
    summary.textContent = `${steps.filter(s => s.isCompleted).length}/${steps.length}`;
    list.innerHTML = steps.map(s => `
        <div class="step-row ${s.isCompleted ? 'done' : ''}">
            <label><input type="checkbox" class="check" ${s.isCompleted ? 'checked' : ''} onchange="toggleMicroStep('${s.id}')"><span class="truncate">${esc(s.title)}</span></label>
            <button class="btn-icon" style="width:24px;height:24px" onclick="deleteMicroStep('${s.id}')" aria-label="Remove step"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
        </div>`).join('');
}

function addPresetMicroStep(title, mins) {
    const task = getActiveTask();
    if (!task) { UI.toast('Pick a cut first.'); return; }
    task.microSteps.push({ id: 'ms-' + generateId(), title: `${title} (${mins}m)`, isCompleted: false });
    saveStateLocally();
    renderMicroSteps(task);
    renderStudioContent();
    safeCreateIcons();
}

function addCustomMicroStep() {
    const input = document.getElementById('custom-step-input');
    const val = input.value.trim();
    const task = getActiveTask();
    if (!val) return;
    if (!task) { UI.toast('Pick a cut first.'); return; }
    task.microSteps.push({ id: 'ms-' + generateId(), title: val, isCompleted: false });
    input.value = '';
    saveStateLocally();
    renderMicroSteps(task);
    renderStudioContent();
    safeCreateIcons();
}

function toggleMicroStep(stepId) {
    const task = getActiveTask();
    const s = task ? task.microSteps.find(x => x.id === stepId) : null;
    if (!s) return;
    s.isCompleted = !s.isCompleted;
    if (s.isCompleted) playSound('tick');
    saveStateLocally();
    renderMicroSteps(task);
    renderStudioContent();
    safeCreateIcons();
}

function deleteMicroStep(stepId) {
    const task = getActiveTask();
    if (!task) return;
    task.microSteps = task.microSteps.filter(x => x.id !== stepId);
    saveStateLocally();
    renderMicroSteps(task);
    renderStudioContent();
    safeCreateIcons();
}

// ============================================================================
// 8. CURRENT TRACK SHEET
// ============================================================================

function renderTasks() {
    const p = getActiveProject();
    const list = document.getElementById('track-list');
    if (!p) { list.innerHTML = ''; return; }
    document.getElementById('track-title').textContent = trackPathLabel(p);
    const tasks = p.tasks || [];
    const pending = tasks.filter(t => !t.isCompleted);
    const done = tasks.filter(t => t.isCompleted);
    document.getElementById('track-progress').textContent = `${done.length}/${tasks.length} tallied`;

    list.innerHTML = pending.length === 0
        ? `<div class="empty-note">This track is clear. Add a cut below, or pick another track on the phase rail.</div>`
        : pending.map(t => {
            const isCurrent = t.id === p.activeTaskId;
            const meta = [
                t.actualTime > 0 ? `logged ${formatTimeHuman(t.actualTime)}` : null,
                t.estimatedTime > 0 ? `box ${Math.round(t.estimatedTime / 60)}m` : null,
                t.deadline ? `due ${t.deadline}` : null,
                t.lastParkedContext ? 'anchor set' : null
            ].filter(Boolean).join(' · ');
            return `
            <div class="cut-row ${isCurrent ? 'is-active' : ''}" onclick="selectTask('${t.id}')">
                <input type="checkbox" class="check" onclick="event.stopPropagation()" onchange="toggleTaskComplete('${t.id}', event)" aria-label="Tally ${esc(t.title)}">
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2 min-w-0">${readinessTagHTML(t, true)}<span class="cut-title">${esc(t.title)}</span></div>
                    ${meta ? `<div class="cut-meta">${esc(meta)}</div>` : ''}
                </div>
                <div class="flex items-center shrink-0">
                    <button class="btn-icon pin-btn ${t.isOnDeck ? 'is-pinned' : ''}" onclick="toggleTaskOnDeck('${p.id}', '${t.id}', event)" title="${t.isOnDeck ? 'Unpin from the Front Rail' : 'Pin to the Front Rail (max 3)'}" aria-label="Pin">★</button>
                    <button class="btn-icon" onclick="event.stopPropagation(); openTaskSlicerModal('${p.id}', '${t.id}')" title="Slice It" aria-label="Slice"><i data-lucide="scissors" class="w-3.5 h-3.5"></i></button>
                    <button class="btn-icon" onclick="deleteTask('${t.id}', event)" title="Delete cut" aria-label="Delete"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                </div>
            </div>`;
        }).join('');

    const wrap = document.getElementById('track-done-wrap');
    wrap.classList.toggle('hidden', done.length === 0);
    document.getElementById('track-done-label').textContent = `Tallied cuts (${done.length})`;
    const doneList = document.getElementById('track-done-list');
    doneList.classList.toggle('hidden', !appState.completedTasksDrawerOpen);
    document.getElementById('track-done-toggle').setAttribute('aria-expanded', String(!!appState.completedTasksDrawerOpen));
    doneList.innerHTML = done.map(t => `
        <div class="cut-row is-done">
            <input type="checkbox" class="check" checked onchange="toggleTaskComplete('${t.id}', event)" aria-label="Reopen ${esc(t.title)}">
            <span class="cut-title flex-1">${esc(t.title)}</span>
            <span class="mono text-[10px] text-muted">${formatTimeHuman(t.actualTime)}</span>
        </div>`).join('');
}

function handleAddTask() {
    const input = document.getElementById('quick-add-input');
    const type = document.getElementById('quick-add-type').value;
    const title = input.value.trim();
    const p = getActiveProject();
    if (!title) { input.focus(); return; }
    if (!p) { UI.toast('Create a sheet in the Vault first.'); return; }
    const root = getRootProject(p);
    const railFull = root ? getOnDeckTasksForRoot(root.id).length >= 3 : true;
    const task = makeTask(title, { readiness: type, isOnDeck: !railFull });
    p.tasks.push(task);
    if (!p.activeTaskId || !(p.tasks.find(t => t.id === p.activeTaskId) || {}).id) p.activeTaskId = task.id;
    input.value = '';
    saveStateLocally();
    renderApp();
    input.focus();
}

function selectTask(taskId) {
    const p = getActiveProject();
    if (!p) return;
    if (isPlaying && appState.activeTimerSession.taskId !== taskId) pauseTimer({});
    p.activeTaskId = taskId;
    saveStateLocally();
    renderApp();
}

function toggleTaskComplete(taskId, e) {
    if (e) e.stopPropagation();
    const p = getActiveProject();
    const task = p ? p.tasks.find(t => t.id === taskId) : null;
    if (!task) return;
    if (!task.isCompleted) {
        if (p.activeTaskId === taskId) { completeActiveTask(); return; }
        logCompletion(task, p);
        markTaskDone(task);
        playSound('complete');
        UI.toast(`Tallied: ${task.title}`, { tone: 'ok' });
    } else {
        task.isCompleted = false;
        task.completionDate = null;
        if (!p.activeTaskId) p.activeTaskId = task.id;
    }
    saveStateLocally();
    renderApp();
}

async function deleteTask(taskId, e) {
    if (e) e.stopPropagation();
    const p = getActiveProject();
    const task = p ? p.tasks.find(t => t.id === taskId) : null;
    if (!task) return;
    const ok = await UI.confirmAction({ title: 'Delete this cut?', body: `“${task.title}” and its starter steps will be removed. Logged session time stays in the Tally Ledger.`, confirmLabel: 'Delete cut', tone: 'alert' });
    if (!ok) return;
    if (isPlaying && appState.activeTimerSession.taskId === taskId) pauseTimer({});
    p.tasks = p.tasks.filter(t => t.id !== taskId);
    if (p.activeTaskId === taskId) {
        const next = p.tasks.find(t => !t.isCompleted);
        p.activeTaskId = next ? next.id : null;
    }
    saveStateLocally();
    renderApp();
}

function toggleCompletedTasksDrawer() {
    appState.completedTasksDrawerOpen = !appState.completedTasksDrawerOpen;
    saveStateLocally({ silent: true });
    renderTasks();
}

// ============================================================================
// 9. SLICE IT MODAL
// ============================================================================

function openTaskSlicerModal(projectId = null, taskId = null) {
    const p = projectId ? findProject(projectId) : getActiveProject();
    const t = p ? (taskId ? p.tasks.find(x => x.id === taskId) : (p.tasks || []).find(x => x.id === p.activeTaskId)) : null;
    if (!p || !t) { UI.toast('Pick a cut to slice first.'); return; }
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
        UI.toast('Now a 20-minute Spike. The only goal is clarity.', { tone: 'ok' });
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
        err.textContent = 'Write at least 2 smaller cuts, or make it a 20-minute Spike instead.';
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
    UI.toast(`Sliced into ${cuts.length} Ready Cuts`, { tone: 'ok' });
    renderApp();
}

// ============================================================================
// 10. FLAT FILE VAULT (1 HEADLINER + 1 CO-PILOT)
// ============================================================================

function sheetStats(proj) {
    const tasks = [proj, ...getAllDescendants(proj.id)].flatMap(x => x.tasks || []);
    return { total: tasks.length, done: tasks.filter(t => t.isCompleted).length, sec: getCumulativeTime(proj.id) };
}

function renderProjectVault() {
    enforceProjectSlotLimits();
    updateSprintCycleUI();
    const headliner = getHeadlinerProject();
    const copilot = getCopilotProject();
    const parked = getParkedRootProjects();
    const completed = getCompletedRootProjects();

    const slotHTML = (proj, role) => {
        if (!proj) {
            return `<div class="empty-note">No ${role === 'headliner' ? 'Headliner' : 'Co-Pilot'} Sheet. Create one above or promote one from the Flat File.</div>`;
        }
        const st = sheetStats(proj);
        return `
            <div class="space-y-3">
                <div>
                    <h3 class="text-base font-semibold text-ink">${esc(proj.title)}</h3>
                    <p class="text-xs text-ink2 mt-0.5">${esc(proj.goal || 'No North Star yet.')}</p>
                </div>
                <div class="mono text-xs text-muted flex flex-wrap gap-x-3">
                    <span>${st.done}/${st.total} cuts</span><span>${formatTimeCompact(st.sec)}</span>${proj.deadline ? `<span>due ${esc(proj.deadline)}</span>` : ''}
                </div>
                <div class="progress-rule"><div class="progress-fill" style="width:${st.total ? Math.round(st.done / st.total * 100) : 0}%"></div></div>
                <div class="flex flex-wrap gap-1.5 pt-1">
                    <button class="btn btn-cut btn-sm" onclick="switchActiveRootSlot('${proj.id}'); enterOperatorMode();">To the bench</button>
                    <button class="btn btn-sm" onclick="TreeScopeEngine.switchProject('${proj.id}'); switchView('board');">Board</button>
                    <button class="btn btn-sm" onclick="parkRootProject('${proj.id}')">File it</button>
                    <button class="btn btn-sm" onclick="finishSheet('${proj.id}')">As-Built</button>
                    ${headliner && copilot ? `<button class="btn btn-ghost btn-sm" onclick="swapSlotRoles()" title="Swap Headliner and Co-Pilot">⇄ Swap slots</button>` : ''}
                </div>
            </div>`;
    };

    document.getElementById('vault-headliner').innerHTML = slotHTML(headliner, 'headliner');
    document.getElementById('vault-copilot').innerHTML = slotHTML(copilot, 'copilot');
    document.getElementById('vault-parked-count').textContent = parked.length;
    document.getElementById('vault-done-count').textContent = completed.length;

    document.getElementById('vault-parked').innerHTML = parked.length === 0
        ? `<p class="text-xs text-muted py-3">The Flat File is empty. New sheets land here when both slots are taken.</p>`
        : parked.map(p => {
            const st = sheetStats(p);
            return `
            <div class="row-line">
                <div class="min-w-0">
                    <div class="text-sm font-semibold text-ink truncate">${esc(p.title)}</div>
                    <div class="mono text-[11px] text-muted truncate">${st.done}/${st.total} cuts · ${formatTimeHuman(st.sec)}${p.goal ? ' · ' + esc(p.goal) : ''}</div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button class="btn btn-sm" onclick="promoteToSlot('${p.id}', 'headliner')">→ Headliner</button>
                    <button class="btn btn-sm" onclick="promoteToSlot('${p.id}', 'copilot')">→ Co-Pilot</button>
                    <button class="btn-icon" onclick="deleteProject('${p.id}')" title="Delete sheet" aria-label="Delete"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                </div>
            </div>`;
        }).join('');

    document.getElementById('vault-done').innerHTML = completed.length === 0
        ? `<p class="text-xs text-muted py-3">No As-Built sheets yet.</p>`
        : completed.map(p => `
            <div class="row-line">
                <div class="min-w-0 flex items-center gap-3">
                    <span class="mini-stamp">As-Built</span>
                    <div class="min-w-0">
                        <div class="text-sm font-semibold text-ink truncate">${esc(p.title)}</div>
                        <div class="mono text-[11px] text-muted">${p.completedAt ? getLocalFormattedDate(new Date(p.completedAt)) : ''} · ${formatTimeHuman(getCumulativeTime(p.id))}</div>
                    </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button class="btn btn-sm" onclick="openProjectRetrospective('${p.id}')">As-Built Sheet</button>
                    <button class="btn btn-ghost btn-sm" onclick="toggleCompleteProject('${p.id}')">Reopen</button>
                </div>
            </div>`).join('');
    safeCreateIcons();
}

function createNewProject() {
    const input = document.getElementById('new-sheet-input');
    const title = input ? input.value.trim() : '';
    if (!title) { if (input) input.focus(); UI.toast('Give the new sheet a title.'); return; }
    const headliner = getHeadlinerProject();
    const copilot = getCopilotProject();
    const role = !headliner ? 'headliner' : (!copilot ? 'copilot' : null);
    const proj = makeProject(title, null, { slotRole: role, isParked: !role });
    appState.projects.push(proj);
    if (role) appState.activeProjectId = proj.id;
    input.value = '';
    enforceProjectSlotLimits();
    saveStateLocally();
    UI.toast(role ? `“${title}” is your ${role === 'headliner' ? 'Headliner' : 'Co-Pilot'} Sheet` : `“${title}” filed in the Flat File (both slots are occupied)`, { tone: 'ok', duration: 4200 });
    renderApp();
}

function parkRootProject(rootId) {
    const p = findProject(rootId);
    if (!p) return;
    if (isPlaying && getRootProject(findProject(appState.activeTimerSession.projectId)) === p) pauseTimer({});
    p.isParked = true;
    p.slotRole = null;
    enforceProjectSlotLimits();
    saveStateLocally();
    UI.toast(`Filed “${p.title}” in the Flat File`);
    renderApp();
}

function swapSlotRoles() {
    const h = getHeadlinerProject();
    const c = getCopilotProject();
    if (!h || !c) return;
    h.slotRole = 'copilot';
    c.slotRole = 'headliner';
    saveStateLocally();
    renderApp();
}

function promoteToSlot(rootId, role) {
    const incoming = findProject(rootId);
    if (!incoming) return;
    const occupant = role === 'headliner' ? getHeadlinerProject() : getCopilotProject();
    if (occupant && occupant.id !== incoming.id) {
        pendingSwap = { incomingId: incoming.id, role, outgoingId: occupant.id };
        document.getElementById('swap-title').textContent = `Swap in “${incoming.title}”`;
        document.getElementById('swap-body').textContent = `“${occupant.title}” leaves the ${role === 'headliner' ? 'Headliner' : 'Co-Pilot'} slot and goes into the Flat File. Leave yourself a breadcrumb so restarting it later is easy.`;
        document.getElementById('swap-breadcrumb').value = '';
        UI.openModal('swap-modal');
        return;
    }
    applyPromotion(incoming, role);
}

function confirmSwap() {
    if (!pendingSwap) { UI.closeModal('swap-modal'); return; }
    const incoming = findProject(pendingSwap.incomingId);
    const outgoing = findProject(pendingSwap.outgoingId);
    const note = document.getElementById('swap-breadcrumb').value.trim();
    if (outgoing) {
        if (isPlaying && getRootProject(findProject(appState.activeTimerSession.projectId)) === outgoing) pauseTimer({});
        if (note) {
            const leaves = getLeafProjects(outgoing.id);
            const leaf = leaves.find(l => l.activeTaskId && (l.tasks || []).some(t => t.id === l.activeTaskId && !t.isCompleted)) || leaves[0];
            const task = leaf ? (leaf.tasks || []).find(t => t.id === leaf.activeTaskId) : null;
            if (task) task.lastParkedContext = { whereStopped: note, next60sAction: `Resume “${task.title}”`, parkedAt: new Date().toISOString() };
            else outgoing.notes = `${outgoing.notes ? outgoing.notes + '\n' : ''}Breadcrumb (${getLocalFormattedDate()}): ${note}`;
        }
        outgoing.isParked = true;
        outgoing.slotRole = null;
    }
    const role = pendingSwap.role;
    pendingSwap = null;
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
    const leaves = getLeafProjects(incoming.id);
    appState.activeProjectId = (leaves[0] || incoming).id;
    enforceProjectSlotLimits();
    saveStateLocally();
    UI.toast(`“${incoming.title}” is now the ${role === 'headliner' ? 'Headliner' : 'Co-Pilot'} Sheet`, { tone: 'ok' });
    renderApp();
}

async function deleteProject(projectId) {
    const proj = findProject(projectId);
    if (!proj) return;
    const count = getAllDescendants(projectId).length;
    const ok = await UI.confirmAction({
        title: `Delete “${proj.title}”?`,
        body: `This removes the sheet${count ? `, its ${count} phases/tracks` : ''} and all their cuts from every synced device. Export a JSON backup first if you might want it back.`,
        confirmLabel: 'Delete sheet',
        tone: 'alert'
    });
    if (!ok) return;
    const ids = new Set([projectId, ...getAllDescendants(projectId).map(d => d.id)]);
    if (isPlaying && ids.has(appState.activeTimerSession.projectId)) pauseTimer({});
    appState.projects = appState.projects.filter(p => !ids.has(p.id));
    if (appState.projects.length === 0) {
        const sample = createSampleState();
        appState.projects = sample.projects;
        appState.activeProjectId = sample.activeProjectId;
    }
    enforceProjectSlotLimits();
    saveStateLocally();
    renderApp();
}

// ============================================================================
// 11. SHEET SETTINGS, AS-BUILT ARCHIVE & CYCLE
// ============================================================================

function openProjectSettingsModal() {
    const root = getRootProject(getActiveProject());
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
        UI.toast('Sheet saved', { tone: 'ok' });
    }
    UI.closeModal('settings-modal');
    renderApp();
}

async function completeSheetFromSettings() {
    const root = findProject(document.getElementById('settings-modal').dataset.rootId);
    if (!root) return;
    closeProjectSettingsModal(true);
    finishSheet(root.id);
}

async function finishSheet(rootId) {
    const p = findProject(rootId);
    if (!p) return;
    const ok = await UI.confirmAction({ title: `File “${p.title}” as As-Built?`, body: 'The sheet leaves the bench and moves to the As-Built Archive with a debrief sheet. You can reopen it later.', confirmLabel: 'File as As-Built' });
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
        enforceProjectSlotLimits();
        saveStateLocally();
        playSound('complete');
        UI.stamp('AS-BUILT', p.title);
        renderApp();
        setTimeout(() => openProjectRetrospective(p.id), 900);
    } else {
        p.completedAt = null;
        p.isParked = true;
        enforceProjectSlotLimits();
        saveStateLocally();
        UI.toast(`Reopened “${p.title}” into the Flat File`);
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
        ? `<p class="p-3 text-xs text-muted">No cuts recorded.</p>`
        : rows.map(r => `
            <div class="history-row">
                <span class="mono text-muted">${r.t.completionDate ? getLocalFormattedDate(new Date(r.t.completionDate)) : 'open'}</span>
                <span class="mono history-dur">${formatTimeHuman(r.t.actualTime)}</span>
                <span class="history-title truncate ${r.t.isCompleted ? '' : 'text-muted'}">${esc(r.t.title)}<span class="text-muted"> · ${esc(r.track)}</span></span>
                ${r.t.isCompleted ? '<span class="mini-stamp">Tallied</span>' : '<span></span>'}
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

function updateSprintCycleUI() {
    const info = getSprintCycleInfo();
    document.getElementById('cycle-label').textContent = `Cycle day ${info.elapsedDays} / ${info.totalDays}`;
    document.getElementById('cycle-left').textContent = `${info.remainingDays}d left`;
    document.getElementById('cycle-fill').style.width = info.progressPct + '%';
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
    updateSprintCycleUI();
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
    UI.toast('Parked on the Scratch Sheet');
}

function renderScratchpadList() {
    const list = document.getElementById('scratch-list');
    const items = appState.scratchpad || [];
    list.innerHTML = items.length === 0
        ? `<p class="text-xs text-muted py-4 text-center">Nothing parked. Your head is clear.</p>`
        : items.map(item => `
            <div class="row-line">
                <div class="min-w-0">
                    <div class="text-sm text-ink">${esc(item.text)}</div>
                    <div class="mono text-[10px] text-muted">${formatRelativeTimeAgo(item.createdAt)}</div>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button class="btn btn-sm" onclick="convertScratchpadToTask('${item.id}')" title="Add to the current track">→ Cut</button>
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
    if (!item || !p) return;
    const task = makeTask(item.text, { notes: 'Captured on the Scratch Sheet' });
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
    { id: 'rain', name: 'Rainy Drafting Window', desc: 'Slate-blue dusk, rain on the glass, tungsten lamp' },
    { id: 'blueprint', name: 'Late-Night Blueprint Table', desc: 'Cyanotype navy, faint isometric grid, cool spotlight' },
    { id: 'dawn', name: 'Quiet Dawn Studio', desc: 'Warm sepia, soft morning light bar, no particles' }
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
    Ambient.start(appState.ambientSound || 'off');
    safeCreateIcons();
}

function closeNightStudio() {
    document.getElementById('night-studio').classList.add('hidden');
    Ambient.stop();
    renderApp();
}

function toggleStudioDrawer() {
    document.getElementById('studio-drawer').classList.toggle('hidden');
    renderStudioControls();
}

function applyStudioAtmosphere() {
    const studio = document.getElementById('night-studio');
    STUDIO_ATMOSPHERES.forEach(a => studio.classList.toggle(`atm-${a.id}`, a.id === appState.studioAtmosphere));
    studio.classList.toggle('glow-on', appState.breathingGlow !== false && !appState.reduceMotion);
    studio.classList.toggle('reduce-motion', !!appState.reduceMotion);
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

function setReduceMotion(on) {
    appState.reduceMotion = !!on;
    saveStateLocally();
    document.documentElement.classList.toggle('reduce-motion', appState.reduceMotion);
    applyStudioAtmosphere();
    updateDials();
}

function renderStudioControls() {
    const opts = document.getElementById('studio-atmos-options');
    if (opts) {
        opts.innerHTML = STUDIO_ATMOSPHERES.map(a => `
            <button class="studio-opt ${a.id === appState.studioAtmosphere ? 'is-active' : ''}" onclick="setStudioAtmosphere('${a.id}')">${a.name}<small>${a.desc}</small></button>`).join('');
    }
    document.querySelectorAll('#studio-sound-seg [data-sound]').forEach(b => b.classList.toggle('is-active', b.dataset.sound === appState.ambientSound));
    const vol = document.getElementById('ambient-volume');
    if (vol) vol.value = appState.ambientVolume;
    const lbl = document.getElementById('ambient-volume-label');
    if (lbl) lbl.textContent = appState.ambientVolume + '%';
    const glow = document.getElementById('studio-glow-toggle');
    if (glow) glow.checked = appState.breathingGlow !== false;
    const motion = document.getElementById('studio-motion-toggle');
    if (motion) motion.checked = !!appState.reduceMotion;
}

function renderStudioContent() {
    if (!isNightStudioOpen()) return;
    const task = getActiveTask();
    const proj = getActiveProject();
    document.getElementById('studio-title').textContent = task ? task.title : 'Pick a cut on the bench first';
    document.getElementById('studio-track').textContent = proj ? trackPathLabel(proj) : '';
    let line = 'Stay with this one cut.';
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
        rules: 'Cloud rules need an update',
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

// Keeps the Operator pointed at something real: a sheet that is on the bench,
// and a pending cut on its current track when none is selected.
function ensureBenchFocus() {
    let active = getActiveProject();
    let root = active ? getRootProject(active) : null;
    if (!root || root.isParked || root.completedAt) {
        if (isPlaying) return;
        const fallback = getHeadlinerProject() || getCopilotProject();
        if (!fallback) return;
        appState.activeProjectId = fallback.id;
        root = fallback;
    }
    const leaf = resolveCurrentLeaf(root);
    const current = (leaf.tasks || []).find(t => t.id === leaf.activeTaskId);
    if (!isPlaying && (!current || current.isCompleted)) {
        const pending = (leaf.tasks || []).filter(t => !t.isCompleted);
        const next = pending.find(t => t.isOnDeck) || pending[0];
        leaf.activeTaskId = next ? next.id : null;
    }
}

function renderApp() {
    enforceProjectSlotLimits();
    ensureBenchFocus();
    document.documentElement.setAttribute('data-theme', appState.theme);
    document.documentElement.classList.toggle('reduce-motion', !!appState.reduceMotion);
    if (currentMode === 'operator') {
        renderStudioGPS();
        renderTasks();
        renderStage();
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
    document.querySelectorAll('[data-dial-svg]').forEach(buildDialSVG);
    document.documentElement.setAttribute('data-theme', appState.theme);
    const d = new Date();
    document.getElementById('title-block-date').textContent = `Sheet 01 · ${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;

    bindEnter('quick-add-input', handleAddTask);
    bindEnter('custom-step-input', addCustomMicroStep);
    bindEnter('scratch-input', submitScratchpadItem);
    bindEnter('new-sheet-input', createNewProject);
    bindEnter('board-add-phase-input', () => TreeScopeEngine.addPhaseFromBar());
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
        renderTasks();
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

    setInterval(() => {
        updateStudioClock();
        if (currentMode === 'operator' && !isPlaying) renderAnchor();
    }, 60000);
});
