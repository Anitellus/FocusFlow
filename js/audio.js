// ============================================================================
// Sectioncut Tally | Drafting-Room Audio (js/audio.js)
// Cue profiles: Pencil click, Woodblock, Studio chime.
// ============================================================================

let audioCtx = null;
let jitterAudioTimer = null;

function getAudioContext() {
    if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
}

// Browsers only allow audio after a gesture; warm the context on the first one.
['pointerdown', 'keydown'].forEach(evt => document.addEventListener(evt, () => {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
}, { passive: true }));

let noiseBuffer = null;
function getNoiseBuffer(ctx) {
    if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
    const len = Math.floor(ctx.sampleRate * 0.5);
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return noiseBuffer;
}

// --- Cue synthesis -----------------------------------------------------------
function noiseBurst(ctx, when, { dur = 0.03, freq = 3000, q = 1, type = 'bandpass', gain = 0.3, dest }) {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(filter); filter.connect(g); g.connect(dest || ctx.destination);
    src.start(when, Math.random() * 0.3);
    src.stop(when + dur + 0.02);
}

function tone(ctx, when, { freq, dur = 0.3, type = 'sine', gain = 0.2, attack = 0.004, dest }) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, when);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(gain, when + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(g); g.connect(dest || ctx.destination);
    osc.start(when);
    osc.stop(when + dur + 0.05);
}

// type: 'start' | 'pause' | 'complete' | 'tick' | 'step'
function playSound(type) {
    if (appState.audioMuted) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
        const now = ctx.currentTime + 0.01;
        const vol = Math.max(0, Math.min(1, (appState.audioVolume ?? 70) / 100));
        if (vol === 0) return;
        const out = ctx.createGain();
        out.gain.value = vol;
        out.connect(ctx.destination);
        const family = appState.audioFamily || 'woodblock';
        const soft = type === 'tick' ? 0.45 : 1;

        if (family === 'pencil') {
            // Mechanical pencil click + graphite scratch.
            if (type === 'complete') {
                noiseBurst(ctx, now, { dur: 0.02, freq: 4200, q: 2, gain: 0.5, dest: out });
                noiseBurst(ctx, now + 0.09, { dur: 0.02, freq: 3600, q: 2, gain: 0.45, dest: out });
                noiseBurst(ctx, now + 0.2, { dur: 0.22, freq: 2600, q: 0.8, gain: 0.12, dest: out });
                tone(ctx, now + 0.2, { freq: 180, dur: 0.12, type: 'triangle', gain: 0.12, dest: out });
            } else {
                const f = type === 'pause' ? 2400 : 3800;
                noiseBurst(ctx, now, { dur: 0.018, freq: f, q: 2.2, gain: 0.5 * soft, dest: out });
                tone(ctx, now, { freq: type === 'pause' ? 140 : 220, dur: 0.05, type: 'triangle', gain: 0.1 * soft, dest: out });
            }
        } else if (family === 'chime') {
            // Quiet studio chime: soft sine partials with long tails.
            if (type === 'complete') {
                tone(ctx, now, { freq: 523.25, dur: 2.2, gain: 0.16, attack: 0.02, dest: out });
                tone(ctx, now, { freq: 1046.5, dur: 1.4, gain: 0.04, attack: 0.02, dest: out });
                tone(ctx, now + 0.22, { freq: 783.99, dur: 2.4, gain: 0.13, attack: 0.02, dest: out });
            } else {
                const f = type === 'pause' ? 392 : 659.25;
                tone(ctx, now, { freq: f, dur: type === 'tick' ? 0.9 : 1.4, gain: 0.12 * soft, attack: 0.015, dest: out });
                tone(ctx, now, { freq: f * 2.01, dur: 0.6, gain: 0.025 * soft, attack: 0.015, dest: out });
            }
        } else {
            // Woodblock: hollow knock with a short body resonance.
            const knock = (when, f, g) => {
                tone(ctx, when, { freq: f, dur: 0.11, type: 'sine', gain: g, attack: 0.002, dest: out });
                tone(ctx, when, { freq: f * 2.7, dur: 0.04, type: 'triangle', gain: g * 0.25, attack: 0.001, dest: out });
                noiseBurst(ctx, when, { dur: 0.015, freq: f * 3, q: 3, gain: g * 0.4, dest: out });
            };
            if (type === 'complete') {
                knock(now, 880, 0.32);
                knock(now + 0.14, 660, 0.3);
            } else {
                knock(now, type === 'pause' ? 560 : 820, 0.32 * soft);
            }
        }
        setTimeout(() => { try { out.disconnect(); } catch (e) { /* already gone */ } }, 3500);
    } catch (e) { /* audio is optional */ }
}

function renderAudioControls() {
    const vol = appState.audioVolume ?? 70;
    const slider = document.getElementById('audio-volume');
    if (slider) slider.value = vol;
    const lbl = document.getElementById('audio-volume-label');
    if (lbl) lbl.textContent = vol + '%';
    document.querySelectorAll('#audio-family-seg [data-family]').forEach(b => b.classList.toggle('is-active', b.dataset.family === appState.audioFamily));
    const mute = document.getElementById('audio-mute-btn');
    if (mute) { mute.textContent = appState.audioMuted ? 'Unmute' : 'Mute'; mute.classList.toggle('btn-ochre', !!appState.audioMuted); }
    const icon = document.getElementById('audio-icon');
    if (icon && icon.getAttribute('data-lucide') !== (appState.audioMuted ? 'volume-x' : 'volume-2')) {
        icon.setAttribute('data-lucide', appState.audioMuted ? 'volume-x' : 'volume-2');
        safeCreateIcons();
    }
    const pulse = document.getElementById('time-pulse-toggle');
    if (pulse) pulse.checked = appState.timePulseEnabled !== false;
    const base = document.getElementById('jitter-audio-base');
    if (base) base.value = String(appState.jitterAudioBase || 300);
    const win = document.getElementById('jitter-audio-window');
    if (win) win.value = String(appState.jitterAudioWindow ?? 30);
}

function toggleMuteAudio() {
    appState.audioMuted = !appState.audioMuted;
    saveStateLocally();
    renderAudioControls();
}

function updateVolume(val) {
    appState.audioVolume = parseInt(val, 10) || 0;
    const lbl = document.getElementById('audio-volume-label');
    if (lbl) lbl.textContent = appState.audioVolume + '%';
    clearTimeout(updateVolume._t);
    updateVolume._t = setTimeout(() => saveStateLocally(), 400);
}

function changeAudioFamily(val) {
    appState.audioFamily = val;
    saveStateLocally();
    renderAudioControls();
    playSound('start');
}

// The time pulse (formerly "jitter audio"): a soft tick every few minutes while
// the clock runs, with a little randomness so it never becomes background noise.
function updateTimePulse() {
    const toggle = document.getElementById('time-pulse-toggle');
    const base = document.getElementById('jitter-audio-base');
    const win = document.getElementById('jitter-audio-window');
    if (toggle) appState.timePulseEnabled = toggle.checked;
    if (base) appState.jitterAudioBase = parseInt(base.value, 10) || 300;
    if (win) appState.jitterAudioWindow = parseInt(win.value, 10) || 0;
    saveStateLocally();
    if (typeof isPlaying !== 'undefined' && isPlaying) scheduleNextAudioJitter();
}

function scheduleNextAudioJitter() {
    stopAudioJitter();
    if (typeof isPlaying === 'undefined' || !isPlaying || appState.timePulseEnabled === false) return;
    const base = appState.jitterAudioBase || 300;
    const windowSec = appState.jitterAudioWindow ?? 30;
    const offset = Math.floor(Math.random() * (windowSec * 2 + 1)) - windowSec;
    jitterAudioTimer = setTimeout(() => {
        if (isPlaying) { playSound('tick'); scheduleNextAudioJitter(); }
    }, Math.max(30, base + offset) * 1000);
}

function stopAudioJitter() {
    if (jitterAudioTimer) clearTimeout(jitterAudioTimer);
    jitterAudioTimer = null;
}
