// ============================================================================
// Sectioncut Tally | Names used across the app (js/labels.js)
// ----------------------------------------------------------------------------
// The one place to rename things. JavaScript reads L.<key>; HTML elements use
// data-l="<key>" (text) or data-l-ph="<key>" (placeholder).
// ============================================================================

const L = {
    // The two screens
    operator: 'Operator', operatorSub: 'Do the work',
    architect: 'Architect', architectSub: 'Plan the work',

    // Project structure
    mainProject: 'Main project',
    sideProject: 'Co-pilot project',
    phase: 'Phase', phases: 'Phases',
    section: 'Section', sections: 'Sections',
    goal: 'North Star',

    // Tasks
    ready: '⚡ Ready', readyShort: '⚡ Ready',
    spike: '🔍 Explore · 20 min', spikeShort: '🔍 Explore',
    boulder: '🐘 Overwhelming', boulderShort: '🐘 Overwhelming',
    readiness: 'Task size',
    sliceIt: 'Slice It',
    justExplore: 'Explore & Understand ~20 mins',
    specifics: 'Specifics',
    steps: 'Micro-steps',
    timeBox: 'Time limit (optional)',
    openFlow: 'No time limit',
    taskNotes: 'What’s done look like?',
    dueDate: 'Target date (optional)',

    // Stopwatch
    dial: 'Drafting Dial',
    dialReady: 'Ready when you are',
    dialRunning: 'In flow',
    dialPaused: 'Paused',
    dialOver: 'min over',
    dialBoulder: 'Slice before starting', dialBoulderHint: 'Click to slice',

    // Screens and tools
    nightStudio: 'Focus Room',
    atmosphere: 'Background',
    glow: 'Breathing glow',
    audioCues: 'Sounds',
    importPlan: 'Import a plan',
    projectSummary: 'Project summary',
    pastDue: 'Recalibrate',
    paceBreak: 'Break time',

    horizons: 'Horizons',
    saveSync: 'Save & sync',
    strayThoughts: 'Stray Thoughts',
    currentTask: 'Current task',
    workOnThis: 'Work on this',

    // Progress
    rhythm: 'This week’s rhythm',
    timeSpent: 'Time spent',
    tasksDone: 'Tasks done',
    calibration: 'Time used vs. planned',
    activityGrid: 'Last 30 days',
    dormant: 'Waiting for you',
    history: 'History',
    outputLog: 'Results', numbers: 'Numbers', photos: 'Photos', toWorkOn: 'To work on'
};

function applyLabels(scope = document) {
    scope.querySelectorAll('[data-l]').forEach(el => { if (L[el.dataset.l]) el.textContent = L[el.dataset.l]; });
    scope.querySelectorAll('[data-l-ph]').forEach(el => { if (L[el.dataset.lPh]) el.placeholder = L[el.dataset.lPh]; });
}
