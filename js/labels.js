// ============================================================================
// Sectioncut Tally | Names used across the app (js/labels.js)
// ----------------------------------------------------------------------------
// The one place to rename things. JavaScript reads L.<key>; HTML elements use
// data-l="<key>" (text) or data-l-ph="<key>" (placeholder).
// ============================================================================

const L = {
    // The two screens
    operator: 'Operator', operatorSub: 'Execute',
    architect: 'Architect', architectSub: 'Plan & Slice',

    // Project structure
    mainProject: 'Headliner Project',
    sideProject: 'Co-Pilot Project',
    phase: 'Phase', phases: 'Phases',
    section: 'Track', sections: 'Tracks',
    goal: 'North Star',

    // Tasks
    ready: '⚡ Ready Task', readyShort: '⚡ Ready',
    spike: '🔍 20m Spike', spikeShort: '🔍 Spike',
    boulder: '🐘 Boulder', boulderShort: '🐘 Boulder',
    readiness: 'Readiness',
    sliceIt: 'Slice It',
    steps: 'Tiny Starter Steps',
    timeBox: 'Optional box (min)',
    openFlow: 'Open flow',
    taskNotes: 'Acceptance notes',
    dueDate: 'Optional target date',

    // Stopwatch
    dialReady: 'Ready on the bench',
    dialRunning: 'In flow',
    dialPaused: 'Paused · ready to resume',
    dialOver: 'Bonus flow',
    dialBoulder: 'Slice before starting',

    // Screens and tools
    nightStudio: 'Night Studio',
    atmosphere: 'Atmosphere',
    glow: 'Breathing glow',
    audioCues: 'Audio Cues',
    importPlan: 'Import Blueprint',
    projectSummary: 'As-Built Project',
    pastDue: 'Gentle recalibration',
    paceBreak: 'Pace boundary',

    // Progress
    rhythm: 'Rolling Momentum Battery',
    timeSpent: 'Total Time Tallied',
    tasksDone: 'Tasks Completed',
    calibration: 'Clock Calibration',
    activityGrid: '30-Day Activity Grid',
    dormant: 'Dormant Project Guardian',
    history: 'Tally History',
    outputLog: 'Output Log'
};

function applyLabels(scope = document) {
    scope.querySelectorAll('[data-l]').forEach(el => { if (L[el.dataset.l]) el.textContent = L[el.dataset.l]; });
    scope.querySelectorAll('[data-l-ph]').forEach(el => { if (L[el.dataset.lPh]) el.placeholder = L[el.dataset.lPh]; });
}
