// ============================================================================
// Sectioncut Tally | State, Migration & Personal Cloud Sync (js/storage.js)
// ----------------------------------------------------------------------------
// - Primary local key: sectioncut_tally_v1
// - One-time, non-destructive migration from the legacy key focus_flow_master_v11
//   (the legacy key is read but never written or deleted).
// - Firebase Auth + Firestore sync scoped to the signed-in user's private doc:
//   users/{uid}/sectioncut_tally/workspace
// ============================================================================

// --- Core Shared Utilities ---------------------------------------------------
function generateId() {
    return Math.random().toString(36).slice(2, 11);
}

function getLocalFormattedDate(d) {
    const target = d || new Date();
    const year = target.getFullYear();
    const month = String(target.getMonth() + 1).padStart(2, '0');
    const day = String(target.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// Parses YYYY-MM-DD as a local calendar date (avoids UTC off-by-one).
function parseLocalDate(str) {
    if (!str || typeof str !== 'string') return null;
    const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function formatTimeCompact(totalSeconds) {
    totalSeconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const h = Math.floor(totalSeconds / 3600), m = Math.floor((totalSeconds % 3600) / 60), s = totalSeconds % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatClock(totalSeconds) {
    totalSeconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const h = Math.floor(totalSeconds / 3600), m = Math.floor((totalSeconds % 3600) / 60), s = totalSeconds % 60;
    return h > 0
        ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
        : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatTimeHuman(totalSeconds) {
    totalSeconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    if (totalSeconds < 60) return totalSeconds === 0 ? '0m' : `${totalSeconds}s`;
    const h = Math.floor(totalSeconds / 3600), m = Math.floor((totalSeconds % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatRelativeTimeAgo(isoDate) {
    if (!isoDate) return 'recently';
    const diffMs = Date.now() - new Date(isoDate).getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 2) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return days === 1 ? 'yesterday' : `${days} days ago`;
}

// HTML-escape any user-provided text before it is placed into innerHTML.
function esc(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function safeCreateIcons() {
    try { if (typeof lucide !== 'undefined') lucide.createIcons(); } catch (e) { /* icons are decorative */ }
}

function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}

// --- Keys, Defaults & Device Identity ----------------------------------------
const STORAGE_KEY = 'sectioncut_tally_v1';
const LEGACY_STORAGE_KEY = 'focus_flow_master_v11';
const SYNC_META_KEY = 'sectioncut_tally_sync_v1';
const DEVICE_KEY = 'sectioncut_tally_device';
const PRE_SYNC_BACKUP_KEY = 'sectioncut_tally_v1_before_sync';

const THEME_IDS = ['vellum', 'blueprint', 'night'];
const LEGACY_THEME_MAP = { light: 'vellum', dark: 'blueprint', earth: 'night', fire: 'night' };
const READINESS_IDS = ['slice', 'spike', 'boulder'];
const ATMOSPHERE_IDS = ['rain', 'blueprint', 'dawn'];
const AMBIENT_SOUND_IDS = ['off', 'rain', 'brown'];
const AUDIO_FAMILY_IDS = ['pencil', 'woodblock', 'chime'];
const DEPRECATED_KEYS = [
    'activeMascotId', 'unlockAllMascotsTest', 'mascotBehavior', 'mascotScale', 'hideUnlockBtn',
    'pickerPrimary', 'pickerSecondary', 'pickerTertiary', 'selectPattern', 'bloomOpacity', 'saveStateDrawerOpen'
];
// Fields that describe *this device's* moment-to-moment state and never travel to the cloud.
const DEVICE_LOCAL_KEYS = ['activeTimerSession', 'continuousFocusSeconds', 'lastPausedAt', 'completedTasksDrawerOpen'];

const DEVICE_ID = (() => {
    try {
        let id = localStorage.getItem(DEVICE_KEY);
        if (!id) { id = 'dev-' + generateId(); localStorage.setItem(DEVICE_KEY, id); }
        return id;
    } catch (e) { return 'dev-' + generateId(); }
})();
const DEVICE_LABEL = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '') ? 'phone' : 'computer';

function createDefaultPrefs() {
    return {
        schema: 'sectioncut_tally',
        version: 1,
        theme: 'vellum',
        activeProjectId: null,
        calendarSelectedProjectId: null,
        activeTimerSession: null,
        liveSession: null,
        continuousFocusSeconds: 0,
        lastPausedAt: null,
        sprintStartDate: new Date().toISOString(),
        sprintCycleDays: 30,
        completedTasksDrawerOpen: false,
        audioFamily: 'woodblock',
        audioVolume: 70,
        audioMuted: false,
        jitterAudioBase: 300,
        jitterAudioWindow: 30,
        timePulseEnabled: true,
        studioAtmosphere: 'rain',
        ambientSound: 'off',
        ambientVolume: 40,
        reduceMotion: false,
        breathingGlow: true,
        collapsedProjects: {},
        scratchpad: [],
        sessionLogs: [],
        projects: [],
        meta: { rev: 0, updatedAt: 0, dirty: false, pristine: false, migratedFrom: null }
    };
}

function makeTask(title, opts = {}) {
    const readiness = READINESS_IDS.includes(opts.readiness) ? opts.readiness : 'slice';
    return {
        id: 't-' + generateId(),
        title: String(title || 'Untitled cut'),
        readiness,
        isOnDeck: !!opts.isOnDeck,
        estimatedTime: opts.estimatedTime !== undefined ? opts.estimatedTime : (readiness === 'spike' ? 20 * 60 : 0),
        actualTime: 0,
        isCompleted: false,
        deadline: opts.deadline || '',
        notes: opts.notes || '',
        createdAt: new Date().toISOString(),
        completionDate: null,
        microSteps: opts.microSteps || [],
        lastParkedContext: null
    };
}

function makeProject(title, parentId = null, extra = {}) {
    return Object.assign({
        id: 'proj-' + generateId(),
        parentId: parentId || null,
        title: String(title || 'Untitled sheet'),
        goal: '',
        deadline: '',
        notes: '',
        retrospectiveNotes: '',
        isParked: false,
        slotRole: null,
        activePhaseId: null,
        totalTimeSpent: 0,
        activeTaskId: null,
        createdAt: new Date().toISOString(),
        completedAt: null,
        progression: { type: 'binary', metrics: [], entries: [], gallery: [] },
        tasks: []
    }, extra);
}

// A small drafting-room sample so a cold start shows how sheets, phases and cuts fit together.
function createSampleState() {
    const st = createDefaultPrefs();
    const root = makeProject('Backyard Deck', null, {
        goal: 'A level, code-clean 12×16 deck ready for the first summer dinner',
        slotRole: 'headliner',
        deadline: getLocalFormattedDate(new Date(Date.now() + 21 * 86400000))
    });
    const layout = makeProject('Layout', root.id);
    const framing = makeProject('Framing', root.id);
    const decking = makeProject('Decking', root.id);
    const t1 = makeTask('Snap chalk lines for footings', { readiness: 'slice', isOnDeck: true });
    t1.microSteps = [{ id: 'ms-' + generateId(), title: 'Find the chalk line and tape (2m)', isCompleted: false }];
    layout.tasks = [t1, makeTask('Check permit setback distances', { readiness: 'spike', isOnDeck: true })];
    framing.tasks = [makeTask('Cut ledger boards', { readiness: 'slice', isOnDeck: true }), makeTask('Frame the whole deck', { readiness: 'boulder' })];
    decking.tasks = [makeTask('Pick a board species', { readiness: 'spike' })];
    layout.activeTaskId = t1.id;
    framing.activeTaskId = framing.tasks[0].id;
    decking.activeTaskId = decking.tasks[0].id;
    root.activePhaseId = layout.id;
    st.projects = [root, layout, framing, decking];
    st.activeProjectId = layout.id;
    st.meta.pristine = true;
    return st;
}

// --- Global State ------------------------------------------------------------
let appState = createDefaultPrefs();

// --- Hierarchy & Slot Queries (shared by every module) -------------------------
function allProjects() { return appState.projects || []; }
function findProject(id) { return allProjects().find(p => p.id === id) || null; }
function findTask(projectId, taskId) {
    const p = findProject(projectId);
    return p ? (p.tasks || []).find(t => t.id === taskId) || null : null;
}

function getActiveProject() {
    return findProject(appState.activeProjectId) || allProjects()[0] || null;
}

function getRootProject(proj) {
    let curr = proj;
    let guard = 0;
    while (curr && curr.parentId && guard++ < 10) {
        const parent = findProject(curr.parentId);
        if (!parent) break;
        curr = parent;
    }
    return curr || null;
}

function getChildren(id) { return allProjects().filter(p => p.parentId === id); }
function hasSubProjects(projectId) { return allProjects().some(p => p.parentId === projectId); }

function getLeafProjects(rootId) {
    const leaves = [];
    (function traverse(id, depth) {
        if (depth > 6) return;
        const children = getChildren(id).filter(p => !p.completedAt);
        if (children.length === 0) {
            const node = findProject(id);
            if (node) leaves.push(node);
        } else {
            children.forEach(c => traverse(c.id, depth + 1));
        }
    })(rootId, 0);
    return leaves;
}

function getAllDescendants(rootId) {
    const list = [];
    (function walk(id, depth) {
        if (depth > 6) return;
        getChildren(id).forEach(child => { list.push(child); walk(child.id, depth + 1); });
    })(rootId, 0);
    return list;
}

function getProjectDepth(projectId) {
    let depth = 0;
    let curr = findProject(projectId);
    while (curr && curr.parentId && depth < 10) {
        depth++;
        curr = findProject(curr.parentId);
    }
    return depth;
}

// The depth-1 ancestor ("phase") of a node, or null for a root.
function getPhaseOf(proj) {
    let curr = proj;
    let guard = 0;
    while (curr && curr.parentId && guard++ < 10) {
        const parent = findProject(curr.parentId);
        if (!parent) return null;
        if (!parent.parentId) return curr;
        curr = parent;
    }
    return null;
}

function getCumulativeTime(projectId) {
    const p = findProject(projectId);
    if (!p) return 0;
    let total = p.totalTimeSpent || 0;
    getChildren(projectId).forEach(sp => { total += getCumulativeTime(sp.id); });
    return total;
}

function getActiveRootProjects() { return allProjects().filter(p => !p.parentId && !p.isParked && !p.completedAt); }
function getParkedRootProjects() { return allProjects().filter(p => !p.parentId && p.isParked && !p.completedAt); }
function getCompletedRootProjects() { return allProjects().filter(p => !p.parentId && p.completedAt); }

// Strict 1 Headliner + 1 Co-Pilot: overflow roots are parked in the Flat File, never deleted.
function enforceProjectSlotLimits() {
    allProjects().forEach(p => {
        if (p.parentId) p.slotRole = null;
        if (p.completedAt || p.isParked) p.slotRole = null;
    });
    const activeRoots = getActiveRootProjects();
    if (activeRoots.length === 0) return;

    let headliner = activeRoots.find(p => p.slotRole === 'headliner');
    let copilot = activeRoots.find(p => p.slotRole === 'copilot' && (!headliner || p.id !== headliner.id));
    activeRoots.forEach(p => { if (p !== headliner && p !== copilot) p.slotRole = null; });

    if (!headliner) {
        const currentRoot = getRootProject(getActiveProject());
        headliner = (currentRoot && activeRoots.includes(currentRoot) && currentRoot !== copilot)
            ? currentRoot
            : activeRoots.find(p => p !== copilot);
        if (headliner) headliner.slotRole = 'headliner';
    }
    if (!copilot) {
        copilot = activeRoots.find(p => p !== headliner) || null;
        if (copilot) copilot.slotRole = 'copilot';
    }
    activeRoots.forEach(p => {
        if (p !== headliner && p !== copilot) { p.isParked = true; p.slotRole = null; }
    });

    const activeRoot = getRootProject(getActiveProject());
    if (!activeRoot || activeRoot.isParked || activeRoot.completedAt) {
        const target = headliner || copilot;
        if (target) {
            const leaves = getLeafProjects(target.id);
            appState.activeProjectId = (leaves[0] || target).id;
        }
    }
}

function getHeadlinerProject() { return getActiveRootProjects().find(p => p.slotRole === 'headliner') || null; }
function getCopilotProject() { return getActiveRootProjects().find(p => p.slotRole === 'copilot') || null; }

function getTaskReadiness(task) {
    return task && READINESS_IDS.includes(task.readiness) ? task.readiness : 'slice';
}

function getOnDeckTasksForRoot(rootId) {
    const root = findProject(rootId);
    const scope = [root, ...getAllDescendants(rootId)].filter(Boolean);
    const starred = [];
    scope.forEach(proj => (proj.tasks || []).forEach(t => {
        if (!t.isCompleted && t.isOnDeck) starred.push({ task: t, project: proj });
    }));
    return starred.slice(0, 3);
}

// --- Normalization & Migration Pipeline ---------------------------------------
const SAFE_ID = /[^A-Za-z0-9_-]/g;
function cleanId(id, prefix) {
    const s = String(id || '').replace(SAFE_ID, '');
    return s || (prefix + generateId());
}

function normalizeTask(raw) {
    const t = Object.assign({}, raw || {});
    t.id = cleanId(t.id, 't-');
    t.title = String(t.title || 'Untitled cut');
    t.readiness = READINESS_IDS.includes(t.readiness) ? t.readiness : 'slice';
    t.isCompleted = !!t.isCompleted;
    t.isOnDeck = !!t.isOnDeck && !t.isCompleted;
    t.estimatedTime = Math.max(0, Math.round(Number(t.estimatedTime) || 0));
    t.actualTime = Math.max(0, Math.round(Number(t.actualTime) || 0));
    t.deadline = typeof t.deadline === 'string' ? t.deadline : '';
    t.notes = typeof t.notes === 'string' ? t.notes : '';
    t.createdAt = t.createdAt || new Date().toISOString();
    t.completionDate = t.isCompleted ? (t.completionDate || null) : null;
    t.microSteps = Array.isArray(t.microSteps) ? t.microSteps
        .filter(m => m && (m.title || typeof m === 'string'))
        .map(m => typeof m === 'string'
            ? { id: 'ms-' + generateId(), title: m, isCompleted: false }
            : { id: cleanId(m.id, 'ms-'), title: String(m.title), isCompleted: !!m.isCompleted }) : [];
    const ctx = t.lastParkedContext;
    t.lastParkedContext = ctx && typeof ctx === 'object'
        ? { whereStopped: String(ctx.whereStopped || ''), next60sAction: String(ctx.next60sAction || ''), parkedAt: ctx.parkedAt || null }
        : null;
    DEPRECATED_KEYS.forEach(k => delete t[k]);
    return t;
}

function normalizeProject(raw) {
    const p = Object.assign({}, raw || {});
    p.id = cleanId(p.id, 'proj-');
    p.parentId = p.parentId ? cleanId(p.parentId, '') || null : null;
    p.title = String(p.title || 'Untitled sheet');
    ['goal', 'deadline', 'notes', 'retrospectiveNotes'].forEach(k => { if (typeof p[k] !== 'string') p[k] = ''; });
    p.isParked = !!p.isParked;
    p.slotRole = ['headliner', 'copilot'].includes(p.slotRole) ? p.slotRole : null;
    p.totalTimeSpent = Math.max(0, Math.round(Number(p.totalTimeSpent) || 0));
    p.createdAt = p.createdAt || new Date().toISOString();
    p.completedAt = p.completedAt || null;
    p.tasks = Array.isArray(p.tasks) ? p.tasks.filter(Boolean).map(normalizeTask) : [];
    if (p.activeTaskId) p.activeTaskId = cleanId(p.activeTaskId, '');
    if (!p.tasks.some(t => t.id === p.activeTaskId)) {
        const next = p.tasks.find(t => !t.isCompleted);
        p.activeTaskId = next ? next.id : null;
    }
    const prog = p.progression && typeof p.progression === 'object' ? p.progression : {};
    p.progression = {
        type: ['metrics', 'gallery', 'binary'].includes(prog.type) ? prog.type : 'binary',
        metrics: Array.isArray(prog.metrics) ? prog.metrics.map(String) : [],
        entries: Array.isArray(prog.entries) ? prog.entries.filter(Boolean).map(e => Object.assign({}, e, { id: cleanId(e.id, 'pe-') })) : [],
        gallery: Array.isArray(prog.gallery) ? prog.gallery.filter(Boolean).map(g => Object.assign({}, g, { id: cleanId(g.id, 'pg-') })) : []
    };
    DEPRECATED_KEYS.forEach(k => delete p[k]);
    return p;
}

// Runs every load, import and cloud pull through one pipeline so legacy FocusFlow
// (v11) data and Sectioncut Tally (v1) data end up in exactly the same shape.
function normalizeState(raw, opts = {}) {
    const src = raw && typeof raw === 'object' ? deepClone(raw) : {};
    const isLegacy = src.schema !== 'sectioncut_tally';
    const out = Object.assign(createDefaultPrefs(), src);

    out.schema = 'sectioncut_tally';
    out.version = 1;
    out.theme = LEGACY_THEME_MAP[out.theme] || (THEME_IDS.includes(out.theme) ? out.theme : 'vellum');
    DEPRECATED_KEYS.forEach(k => delete out[k]);

    out.audioFamily = AUDIO_FAMILY_IDS.includes(out.audioFamily) ? out.audioFamily
        : (out.audioFamily === 'zen' ? 'chime' : (out.audioFamily === 'pip' ? 'pencil' : 'woodblock'));
    out.audioVolume = clampNum(out.audioVolume, 0, 100, 70);
    out.audioMuted = !!out.audioMuted;
    out.studioAtmosphere = ATMOSPHERE_IDS.includes(out.studioAtmosphere) ? out.studioAtmosphere : 'rain';
    out.ambientSound = AMBIENT_SOUND_IDS.includes(out.ambientSound) ? out.ambientSound : 'off';
    out.ambientVolume = clampNum(out.ambientVolume, 0, 100, 40);
    out.reduceMotion = !!out.reduceMotion;
    out.breathingGlow = out.breathingGlow !== false;
    out.timePulseEnabled = out.timePulseEnabled !== false;
    out.jitterAudioBase = clampNum(out.jitterAudioBase, 60, 3600, 300);
    out.jitterAudioWindow = clampNum(out.jitterAudioWindow, 0, 600, 30);
    out.sprintCycleDays = clampNum(out.sprintCycleDays, 7, 120, 30);
    out.continuousFocusSeconds = clampNum(out.continuousFocusSeconds, 0, 86400, 0);

    out.scratchpad = Array.isArray(out.scratchpad) ? out.scratchpad.filter(i => i && i.text)
        .map(i => ({ id: cleanId(i.id, 'sp-'), text: String(i.text), createdAt: i.createdAt || new Date().toISOString(), relatedTaskId: i.relatedTaskId || null })) : [];

    out.sessionLogs = Array.isArray(out.sessionLogs) ? out.sessionLogs.filter(l => l && l.endedAt).map(l => {
        const log = Object.assign({}, l);
        log.durationSeconds = Math.max(0, Math.round(Number(log.durationSeconds) || 0));
        if (!log.kind) {
            // Legacy FocusFlow logged each completion as an extra entry carrying the task's
            // whole lifetime, which double-counted time. Keep it as a completion marker only.
            log.kind = log.completedTask ? 'complete' : 'session';
        }
        if (log.mode === 'zen') log.mode = 'studio';
        return log;
    }) : [];

    out.projects = Array.isArray(out.projects) ? out.projects.filter(p => p && typeof p === 'object').map(normalizeProject) : [];
    // Re-root orphans (parent missing) into the Flat File rather than dropping them.
    const ids = new Set(out.projects.map(p => p.id));
    out.projects.forEach(p => {
        if (p.parentId && !ids.has(p.parentId)) { p.parentId = null; p.isParked = true; }
        if (p.parentId === p.id) p.parentId = null;
    });

    const prevState = appState;
    appState = out;
    try {
        if (out.projects.length === 0 && opts.seedIfEmpty) {
            const sample = createSampleState();
            out.projects = sample.projects;
            out.activeProjectId = sample.activeProjectId;
            out.meta.pristine = true;
        }
        if (!findProject(out.activeProjectId)) out.activeProjectId = (out.projects[0] || {}).id || null;
        // activePhaseId always refers to a depth-1 phase of that root.
        out.projects.filter(p => !p.parentId).forEach(root => {
            const node = findProject(root.activePhaseId);
            if (!node || getRootProject(node) !== root || node.id === root.id) {
                root.activePhaseId = null;
            } else {
                const phase = getPhaseOf(node);
                root.activePhaseId = phase ? phase.id : null;
            }
        });
        enforceProjectSlotLimits();
        // Front Rail hard cap: max 3 pinned cuts per root sheet.
        out.projects.filter(p => !p.parentId).forEach(root => {
            let count = 0;
            [root, ...getAllDescendants(root.id)].forEach(proj => (proj.tasks || []).forEach(t => {
                if (t.isOnDeck) { count++; if (count > 3) t.isOnDeck = false; }
            }));
        });
    } finally {
        appState = prevState;
    }

    const meta = out.meta && typeof out.meta === 'object' ? out.meta : {};
    out.meta = {
        rev: Math.max(0, Number(meta.rev) || 0),
        updatedAt: Number(meta.updatedAt) || 0,
        dirty: !!meta.dirty,
        pristine: !!meta.pristine,
        migratedFrom: meta.migratedFrom || (isLegacy && src.projects ? 'focus_flow_v11' : null),
        deviceId: meta.deviceId || null
    };
    return out;
}

function clampNum(v, min, max, fallback) {
    const n = Number(v);
    if (!isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

// --- Local Persistence ---------------------------------------------------------
let lastQuotaWarning = 0;

// saveStateLocally() is the single write path. Non-silent saves mark the state as
// edited (so it is pushed to the cloud); silent saves are heartbeats and pulls.
function saveStateLocally(opts = {}) {
    if (!opts.silent) {
        appState.meta.updatedAt = Date.now();
        appState.meta.dirty = true;
        appState.meta.pristine = false;
    }
    const write = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
    try {
        write();
    } catch (e) {
        if (e && (e.name === 'QuotaExceededError' || e.code === 22)) {
            if ((appState.sessionLogs || []).length > 300) {
                appState.sessionLogs = appState.sessionLogs.slice(-150);
                try { write(); } catch (inner) { warnQuota(); }
            } else {
                warnQuota();
            }
        }
    }
    if (!opts.silent && typeof CloudSync !== 'undefined') CloudSync.schedulePush();
}

function warnQuota() {
    if (Date.now() - lastQuotaWarning < 60000) return;
    lastQuotaWarning = Date.now();
    if (typeof UI !== 'undefined') UI.toast('Local storage is full. Export a JSON backup and remove some Output Log photos.', { tone: 'alert', duration: 7000 });
}

function getStorageFootprint() {
    let bytes = 0;
    try { bytes = new Blob([localStorage.getItem(STORAGE_KEY) || '']).size; } catch (e) { bytes = 0; }
    return { bytes, kb: Math.round(bytes / 1024), pctOfLocal: Math.min(100, Math.round((bytes / (5 * 1024 * 1024)) * 100)) };
}

function loadInitialState() {
    // 1. Current schema
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return normalizeState(JSON.parse(raw), { seedIfEmpty: true });
    } catch (e) { console.warn('Sectioncut Tally: could not parse saved state, checking legacy key.', e); }

    // 2. One-time non-destructive migration from FocusFlow (legacy key is left untouched)
    try {
        const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (legacyRaw) {
            const legacy = JSON.parse(legacyRaw);
            if (legacy && Array.isArray(legacy.projects)) {
                const migrated = normalizeState(legacy, { seedIfEmpty: true });
                migrated.meta.migratedFrom = 'focus_flow_v11';
                migrated.meta.dirty = true;
                migrated.meta.updatedAt = Date.now();
                // The legacy timer stored its ticks every 5s, so the saved task time is already current.
                migrated.activeTimerSession = null;
                localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
                migrated.meta._justMigrated = true;
                return migrated;
            }
        }
    } catch (e) { console.warn('Sectioncut Tally: legacy FocusFlow data could not be migrated.', e); }

    // 3. Cold start
    const fresh = normalizeState(createSampleState());
    fresh.meta.pristine = true;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh)); } catch (e) { /* private mode */ }
    return fresh;
}

appState = loadInitialState();

// --- JSON Backup & Restore -----------------------------------------------------
function exportDataJSON() {
    const data = deepClone(appState);
    delete data.activeTimerSession;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sectioncut-tally-backup-${getLocalFormattedDate()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    UI.toast('Backup exported', { tone: 'ok' });
}

function importDataJSON(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
        input.value = '';
        let imported;
        try {
            imported = JSON.parse(e.target.result);
        } catch (err) {
            UI.toast('That file is not valid JSON.', { tone: 'alert' });
            return;
        }
        if (!imported || !Array.isArray(imported.projects)) {
            UI.toast('Not a Sectioncut Tally or FocusFlow backup (no projects list).', { tone: 'alert' });
            return;
        }
        const label = imported.schema === 'sectioncut_tally' ? 'Sectioncut Tally' : 'FocusFlow';
        const ok = await UI.confirmAction({
            title: 'Restore this backup?',
            body: `This replaces the workspace on this device with the ${label} backup “${file.name}” (${imported.projects.length} sheets and tracks). Signed in, the restore also syncs to your other devices.`,
            confirmLabel: 'Restore backup',
            tone: 'alert'
        });
        if (!ok) return;
        if (typeof stopTimerForExternalChange === 'function') stopTimerForExternalChange();
        try { localStorage.setItem(PRE_SYNC_BACKUP_KEY, JSON.stringify(appState)); } catch (err) { /* best effort */ }
        const keepRev = appState.meta.rev;
        const next = normalizeState(imported, { seedIfEmpty: true });
        next.meta.rev = keepRev;
        next.activeTimerSession = null;
        appState = next;
        saveStateLocally();
        if (typeof renderApp === 'function') renderApp();
        UI.toast(`Restored ${label} backup`, { tone: 'ok' });
    };
    reader.readAsText(file);
}

// --- Personal Cloud Sync (Firebase Auth + Firestore) ---------------------------
const firebaseConfig = {
    apiKey: "AIzaSyCzpHlAhANEmgZd3tMsfTnHGlbaK9L9sIM",
    authDomain: "focus-flow-app-87591.firebaseapp.com",
    projectId: "focus-flow-app-87591",
    storageBucket: "focus-flow-app-87591.firebasestorage.app",
    messagingSenderId: "233299198976",
    appId: "1:233299198976:web:721adeec2947aa06d384e5"
};

const FIRESTORE_DOC_LIMIT = 1000000;

function readSyncMeta() {
    try { return JSON.parse(localStorage.getItem(SYNC_META_KEY)) || {}; } catch (e) { return {}; }
}
function writeSyncMeta(meta) {
    try { localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta)); } catch (e) { /* ignore */ }
}

function cloudPayload() {
    const data = deepClone(appState);
    DEVICE_LOCAL_KEYS.forEach(k => delete data[k]);
    if (data.meta) { delete data.meta.dirty; delete data.meta._justMigrated; }
    return data;
}

function summarizeState(st) {
    const projects = (st && st.projects) || [];
    const roots = projects.filter(p => !p.parentId);
    const tasks = projects.flatMap(p => p.tasks || []);
    const logs = (st && st.sessionLogs) || [];
    const last = logs.reduce((acc, l) => Math.max(acc, new Date(l.endedAt).getTime() || 0), 0);
    const lastEdit = st && st.meta && st.meta.updatedAt ? st.meta.updatedAt : 0;
    const when = Math.max(last, lastEdit);
    return {
        roots: roots.length,
        cuts: tasks.length,
        done: tasks.filter(t => t.isCompleted).length,
        lastActivity: when,
        label: `${roots.length} sheets · ${tasks.length} cuts · last activity ${when ? formatRelativeTimeAgo(new Date(when).toISOString()) : 'unknown'}`
    };
}

const CloudSync = {
    available: false,
    auth: null,
    db: null,
    user: null,
    docRef: null,
    unsubscribe: null,
    status: 'signed-out',   // signed-out | connecting | synced | pending | offline | rules | error | unavailable
    statusDetail: '',
    lastSyncedAt: null,
    knownRemoteRev: 0,
    pendingRemote: null,
    pushTimer: null,
    pushing: false,
    checkedLegacy: false,
    resolving: false,

    init() {
        try {
            if (typeof firebase === 'undefined' || !firebase.initializeApp) throw new Error('Firebase SDK not loaded');
            if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
            this.auth = firebase.auth();
            this.db = firebase.firestore();
            this.available = true;
        } catch (e) {
            this.available = false;
            this.setStatus('unavailable', 'Cloud sync is offline on this load (Firebase could not load). Local saving still works.');
            return;
        }
        this.auth.getRedirectResult().catch(err => {
            if (err && err.code) UI.toast('Google sign-in failed: ' + (err.message || err.code), { tone: 'alert', duration: 6000 });
        });
        this.auth.onAuthStateChanged(user => this.onAuth(user));
        window.addEventListener('online', () => { if (this.user) { this.setStatus(appState.meta.dirty ? 'pending' : 'synced'); this.schedulePush(500); } });
        window.addEventListener('offline', () => { if (this.user) this.setStatus('offline', 'Offline. Edits are saved on this device and will sync when you reconnect.'); });
        // Apply a deferred cloud update once the user stops typing.
        document.addEventListener('focusout', () => setTimeout(() => this.flushPending(), 300));
    },

    setStatus(status, detail = '') {
        this.status = status;
        this.statusDetail = detail;
        if (typeof renderCloudStatus === 'function') renderCloudStatus();
    },

    signIn() {
        if (!this.available) {
            UI.toast('Cloud sync is unavailable right now. Check your connection and reload.', { tone: 'alert' });
            return;
        }
        const provider = new firebase.auth.GoogleAuthProvider();
        this.auth.signInWithPopup(provider).catch(err => {
            const code = err && err.code;
            if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/cancelled-popup-request') {
                this.auth.signInWithRedirect(provider);
                return;
            }
            if (code === 'auth/popup-closed-by-user') return;
            UI.toast('Google sign-in failed: ' + (err.message || code), { tone: 'alert', duration: 6000 });
        });
    },

    signOut() {
        if (!this.auth) return;
        if (this.unsubscribe) { this.unsubscribe(); this.unsubscribe = null; }
        this.auth.signOut();
    },

    onAuth(user) {
        if (this.unsubscribe) { this.unsubscribe(); this.unsubscribe = null; }
        this.user = user || null;
        this.checkedLegacy = false;
        this.pendingRemote = null;
        if (!user) {
            this.docRef = null;
            this.setStatus('signed-out');
            return;
        }
        const meta = readSyncMeta();
        if (meta.uid !== user.uid) writeSyncMeta({ uid: user.uid, lastSyncedRev: 0, lastSyncedAt: null });
        this.lastSyncedAt = readSyncMeta().lastSyncedAt || null;
        this.docRef = this.db.collection('users').doc(user.uid).collection('sectioncut_tally').doc('workspace');
        this.setStatus('connecting');
        this.unsubscribe = this.docRef.onSnapshot(
            doc => this.onSnapshot(doc),
            err => this.onError(err)
        );
    },

    onError(err) {
        console.warn('Cloud sync notice:', err);
        if (err && err.code === 'permission-denied') {
            this.setStatus('rules', 'Firestore rules block the new private path users/{uid}/sectioncut_tally. Update the rules (see README → Firestore Rules). Your work is safe on this device.');
        } else if (err && err.code === 'unavailable') {
            this.setStatus('offline', 'Offline. Edits are saved on this device and will sync when you reconnect.');
        } else {
            this.setStatus('error', (err && err.message) || 'Cloud sync error');
        }
    },

    onSnapshot(doc) {
        if (doc.metadata && doc.metadata.hasPendingWrites) return;
        if (!doc.exists) { this.handleMissingDoc(); return; }
        const data = doc.data() || {};
        const remoteRev = Number(data.meta && data.meta.rev) || 0;
        this.knownRemoteRev = Math.max(this.knownRemoteRev, remoteRev);
        const syncMeta = readSyncMeta();
        const lastSyncedRev = Number(syncMeta.lastSyncedRev) || 0;

        if (remoteRev <= lastSyncedRev) {
            // Nothing new from other devices.
            if (appState.meta.dirty) this.schedulePush(400);
            else this.markSynced(lastSyncedRev);
            return;
        }
        if (appState.meta.pristine || !appState.meta.dirty) {
            this.applyOrDefer(data);
        } else {
            this.resolveConflict(data, 'cloud');
        }
    },

    async handleMissingDoc() {
        if (this.resolving) return;
        if (!this.checkedLegacy) {
            this.checkedLegacy = true;
            let legacy = null;
            try {
                const snap = await this.db.collection('focus_flow').doc('user_workspace').get();
                if (snap.exists) legacy = snap.data();
            } catch (e) { legacy = null; /* legacy doc unreadable: just publish local */ }
            if (legacy && Array.isArray(legacy.projects) && legacy.projects.length > 0) {
                if (appState.meta.pristine) {
                    this.adoptRemote(legacy, { markDirty: true });
                    UI.toast('Restored your FocusFlow cloud workspace into Sectioncut Tally', { tone: 'ok', duration: 5000 });
                } else {
                    await this.resolveConflict(legacy, 'legacy');
                    return;
                }
            }
        }
        appState.meta.dirty = true;
        this.pushNow();
    },

    async resolveConflict(remoteData, source) {
        if (this.resolving) return;
        this.resolving = true;
        const local = summarizeState(appState);
        const remote = summarizeState(remoteData);
        const recommendCloud = remote.lastActivity > local.lastActivity;
        const sourceLabel = source === 'legacy' ? 'FocusFlow cloud copy' : 'Cloud copy';
        const choice = await UI.choose({
            title: source === 'legacy' ? 'Found your FocusFlow cloud workspace' : 'This device and the cloud both changed',
            body: source === 'legacy'
                ? 'Pick which workspace becomes your Sectioncut Tally workspace on every device. The other copy is kept as a safety backup on this device (and the old FocusFlow cloud document is never changed).'
                : 'Edits were made here while another device also synced. Pick the copy to keep. The other one is saved as a backup on this device.',
            options: [
                { value: 'local', label: 'Keep this device', detail: local.label, recommended: !recommendCloud },
                { value: 'remote', label: `Use the ${sourceLabel.toLowerCase()}`, detail: remote.label, recommended: recommendCloud }
            ],
            dismissible: false
        });
        this.resolving = false;
        if (choice === 'remote') {
            try { localStorage.setItem(PRE_SYNC_BACKUP_KEY, JSON.stringify(appState)); } catch (e) { /* best effort */ }
            this.adoptRemote(remoteData, { markDirty: source === 'legacy' });
            if (source === 'legacy') this.pushNow();
        } else {
            appState.meta.dirty = true;
            this.pushNow();
        }
    },

    isBusyEditing() {
        const el = document.activeElement;
        const typing = el && el !== document.body && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
        const guardedModal = !!document.querySelector('.modal-layer.is-open[data-sync-guard]');
        return typing || guardedModal;
    },

    applyOrDefer(data) {
        if (this.isBusyEditing()) {
            this.pendingRemote = data;
            this.setStatus('pending', 'A newer copy from another device will apply when you finish typing.');
            return;
        }
        this.adoptRemote(data, { markDirty: false });
    },

    flushPending() {
        if (!this.pendingRemote || this.isBusyEditing()) return;
        const data = this.pendingRemote;
        this.pendingRemote = null;
        if (appState.meta.dirty) { this.resolveConflict(data, 'cloud'); return; }
        this.adoptRemote(data, { markDirty: false });
    },

    // Replace the workspace with a remote copy while keeping this device's running
    // timer and other device-local fields intact.
    adoptRemote(data, { markDirty }) {
        const keep = {};
        DEVICE_LOCAL_KEYS.forEach(k => { keep[k] = appState[k]; });
        const next = normalizeState(data, { seedIfEmpty: true });
        DEVICE_LOCAL_KEYS.forEach(k => { next[k] = keep[k]; });
        const remoteRev = next.meta.rev || 0;
        next.meta.dirty = !!markDirty;
        next.meta.pristine = false;
        appState = next;
        if (appState.activeTimerSession && !findTask(appState.activeTimerSession.projectId, appState.activeTimerSession.taskId)) {
            // The running cut was deleted on another device: close the session cleanly.
            if (typeof stopTimerForExternalChange === 'function') stopTimerForExternalChange();
        }
        saveStateLocally({ silent: true });
        if (!markDirty) this.markSynced(remoteRev);
        if (typeof renderApp === 'function') renderApp();
    },

    markSynced(rev) {
        this.lastSyncedAt = new Date().toISOString();
        const meta = readSyncMeta();
        writeSyncMeta({ uid: this.user ? this.user.uid : meta.uid, lastSyncedRev: Math.max(Number(rev) || 0, Number(meta.lastSyncedRev) || 0), lastSyncedAt: this.lastSyncedAt });
        this.setStatus(navigator.onLine === false ? 'offline' : 'synced');
    },

    schedulePush(delay = 2500) {
        if (!this.user || !this.docRef) return;
        if (this.pushTimer) clearTimeout(this.pushTimer);
        if (this.status === 'synced') this.setStatus('pending');
        this.pushTimer = setTimeout(() => this.pushNow(), delay);
    },

    pushNow() {
        if (this.pushTimer) { clearTimeout(this.pushTimer); this.pushTimer = null; }
        if (!this.user || !this.docRef || this.resolving) return;
        if (!appState.meta.dirty) return;
        if (this.pushing) { this.schedulePush(1500); return; }

        const rev = Math.max(appState.meta.rev || 0, this.knownRemoteRev || 0) + 1;
        const stamp = appState.meta.updatedAt;
        const payload = cloudPayload();
        payload.meta = Object.assign({}, payload.meta, { rev, updatedAt: Date.now(), deviceId: DEVICE_ID });
        const size = new Blob([JSON.stringify(payload)]).size;
        if (size > FIRESTORE_DOC_LIMIT * 0.98) {
            this.setStatus('error', `Workspace is ${Math.round(size / 1024)} KB, over the 1 MB cloud limit. Remove some Output Log photos to resume syncing.`);
            return;
        }
        this.pushing = true;
        this.setStatus(navigator.onLine === false ? 'offline' : 'pending');
        this.docRef.set(payload).then(() => {
            this.pushing = false;
            this.knownRemoteRev = Math.max(this.knownRemoteRev, rev);
            appState.meta.rev = rev;
            if (appState.meta.updatedAt === stamp) appState.meta.dirty = false;
            saveStateLocally({ silent: true });
            this.markSynced(rev);
            if (appState.meta.dirty) this.schedulePush();
        }).catch(err => {
            this.pushing = false;
            this.onError(err);
        });
    },

    syncNow() {
        if (!this.user) { this.signIn(); return; }
        if (appState.meta.dirty) { this.pushNow(); return; }
        this.setStatus('connecting');
        this.docRef.get({ source: 'server' }).then(doc => {
            if (!doc.exists) { this.handleMissingDoc(); return; }
            const data = doc.data() || {};
            const remoteRev = Number(data.meta && data.meta.rev) || 0;
            this.knownRemoteRev = Math.max(this.knownRemoteRev, remoteRev);
            if (remoteRev > (Number(readSyncMeta().lastSyncedRev) || 0)) this.applyOrDefer(data);
            else this.markSynced(remoteRev);
            UI.toast('Synced', { tone: 'ok' });
        }).catch(err => this.onError(err));
    }
};

function signInWithGoogle() { CloudSync.signIn(); }
function signOutUser() { CloudSync.signOut(); }
function manualCloudSync() { CloudSync.syncNow(); }
