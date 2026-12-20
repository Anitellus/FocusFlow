// ============================================================================
// Sectioncut Tally | Tally Ledger (js/ledger.js)
// Merges the old Momentum Retrospective (analytics.js) and Project Progression
// (progression.js) into one calm view: 5 gauges + a per-sheet Output Log.
// ============================================================================

const Ledger = {
    rangeDays: 30,
    outputProjectId: null,
    DAILY_TARGET_SEC: 25 * 60,

    setRange(days) {
        this.rangeDays = days;
        this.render();
    },

    render() {
        this.renderTabs();
        this.renderMomentum();
        this.renderOutputLog();
        safeCreateIcons();
    },

    renderTabs() {
        document.querySelectorAll('[data-ledger-range]').forEach(btn => {
            btn.classList.toggle('is-active', Number(btn.dataset.ledgerRange) === this.rangeDays);
        });
    },

    // Session time comes only from real timer segments (kind === 'session').
    sessionLogsInRange(cutoffMs) {
        return (appState.sessionLogs || []).filter(l => l.kind === 'session' && new Date(l.endedAt).getTime() >= cutoffMs);
    },

    cutoffFor(days) {
        if (days >= 9999) return 0;
        if (days === 1) {
            const d = new Date(); d.setHours(0, 0, 0, 0);
            return d.getTime();
        }
        return Date.now() - days * 86400000;
    },

    secondsByLocalDay() {
        const buckets = {};
        (appState.sessionLogs || []).forEach(l => {
            if (l.kind !== 'session') return;
            const ds = getLocalFormattedDate(new Date(l.endedAt));
            buckets[ds] = (buckets[ds] || 0) + (l.durationSeconds || 0);
        });
        return buckets;
    },

    renderMomentum() {
        const mount = document.getElementById('ledger-momentum');
        if (!mount) return;
        const cutoff = this.cutoffFor(this.rangeDays);
        const logs = this.sessionLogsInRange(cutoff);
        const totalSec = logs.reduce((acc, l) => acc + (l.durationSeconds || 0), 0);

        const allTasks = allProjects().flatMap(p => (p.tasks || []).map(t => ({ t, p })));
        const completed = allTasks.filter(({ t }) => t.isCompleted && t.completionDate && new Date(t.completionDate).getTime() >= cutoff);
        const boxed = completed.filter(({ t }) => t.estimatedTime > 0);
        const estSum = boxed.reduce((a, { t }) => a + t.estimatedTime, 0);
        const actSum = boxed.reduce((a, { t }) => a + t.actualTime, 0);
        const calibration = estSum > 0 ? Math.round((actSum / estSum) * 100) : null;

        // Rolling Momentum Battery: forgiving 5-of-7-day rhythm on local calendar days.
        const byDay = this.secondsByLocalDay();
        let weighted = 0, activeDays = 0;
        for (let i = 0; i < 7; i++) {
            const ds = getLocalFormattedDate(new Date(Date.now() - i * 86400000));
            const sec = byDay[ds] || 0;
            weighted += Math.min(sec, this.DAILY_TARGET_SEC);
            if (sec > 0) activeDays++;
        }
        const battery = Math.min(100, Math.round((weighted / (5 * this.DAILY_TARGET_SEC)) * 100));

        // 30-Day Activity Grid
        let grid = '';
        for (let i = 29; i >= 0; i--) {
            const d = new Date(Date.now() - i * 86400000);
            const ds = getLocalFormattedDate(d);
            const sec = byDay[ds] || 0;
            const lv = sec === 0 ? 0 : sec <= 600 ? 1 : sec <= 1800 ? 2 : sec <= 3600 ? 3 : sec <= 7200 ? 4 : 5;
            grid += `<div class="grid30-cell lv${lv}" title="${ds}: ${formatTimeHuman(sec)}"><span>${d.getDate()}</span></div>`;
        }

        // Dormant Sheet Guardian: active root sheets untouched for 14+ days.
        const dormant = getActiveRootProjects().map(root => {
            const scope = [root, ...getAllDescendants(root.id)];
            const ids = new Set(scope.map(p => p.id));
            let last = new Date(root.createdAt || 0).getTime();
            scope.forEach(p => (p.tasks || []).forEach(t => {
                last = Math.max(last, new Date(t.completionDate || t.createdAt || 0).getTime());
            }));
            (appState.sessionLogs || []).forEach(l => { if (ids.has(l.projectId)) last = Math.max(last, new Date(l.endedAt).getTime()); });
            return { root, days: Math.floor((Date.now() - last) / 86400000) };
        }).filter(x => x.days >= 14);

        // Tally History (sessions + completions), newest first.
        const history = (appState.sessionLogs || [])
            .filter(l => new Date(l.endedAt).getTime() >= cutoff)
            .sort((a, b) => new Date(b.endedAt) - new Date(a.endedAt))
            .slice(0, 80);

        const rangeLabel = { 1: 'today', 7: 'last 7 days', 30: 'last 30 days', 9999: 'all time' }[this.rangeDays] || '';

        mount.innerHTML = `
            <section class="sheet ledger-battery">
                <div class="flex items-center justify-between gap-4">
                    <div>
                        <div class="label-mono">Gauge 01 · Rolling Momentum Battery</div>
                        <p class="text-xs text-ink2 mt-1">Forgiving rhythm: 25 minutes on any 5 of the last 7 days fills it. ${activeDays} of 7 days had bench time.</p>
                    </div>
                    <div class="mono text-3xl font-semibold text-ink">${battery}<span class="text-base text-muted">%</span></div>
                </div>
                <div class="battery-rule mt-3"><div class="battery-fill" style="width:${battery}%"></div>${[1, 2, 3, 4].map(i => `<i style="left:${i * 20}%"></i>`).join('')}</div>
            </section>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <section class="sheet stat-block">
                    <div class="label-mono">Gauge 02 · Total Time Tallied</div>
                    <div class="mono stat-value">${formatTimeHuman(totalSec)}</div>
                    <div class="stat-sub">${logs.length} bench sessions · ${rangeLabel}</div>
                </section>
                <section class="sheet stat-block">
                    <div class="label-mono">Gauge 03 · Cuts Completed</div>
                    <div class="mono stat-value">${completed.length}</div>
                    <div class="stat-sub">tallied · ${rangeLabel}</div>
                </section>
                <section class="sheet stat-block">
                    <div class="label-mono">Clock Calibration</div>
                    <div class="mono stat-value">${calibration === null ? '—' : calibration + '%'}</div>
                    <div class="stat-sub">${calibration === null ? 'No boxed cuts finished in range' : `actual vs. boxed time on ${boxed.length} cut${boxed.length === 1 ? '' : 's'}`}</div>
                </section>
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-5 gap-3">
                <section class="sheet lg:col-span-3 p-4">
                    <div class="flex items-center justify-between mb-3">
                        <div class="label-mono">Gauge 04 · 30-Day Activity Grid</div>
                        <div class="grid30-legend">${[0, 1, 2, 3, 4, 5].map(l => `<i class="grid30-cell lv${l}"></i>`).join('')}</div>
                    </div>
                    <div class="grid30">${grid}</div>
                </section>
                <section class="sheet lg:col-span-2 p-4">
                    <div class="label-mono mb-3">Gauge 05 · Dormant Sheet Guardian</div>
                    ${dormant.length === 0
                        ? `<p class="text-xs text-ink2">Every active sheet has been touched in the last 14 days.</p>`
                        : dormant.map(d => `
                            <div class="row-line">
                                <div class="min-w-0">
                                    <div class="text-sm font-semibold text-ink truncate">${esc(d.root.title)}</div>
                                    <div class="mono text-xs text-ochre">${d.days} days untouched</div>
                                </div>
                                <button class="btn btn-sm" onclick="switchActiveRootSlot('${d.root.id}'); enterOperatorMode();">Return to it</button>
                            </div>`).join('')}
                </section>
            </div>

            <section class="sheet p-0 overflow-hidden">
                <div class="px-4 py-3 rule-b flex items-center justify-between">
                    <div class="label-mono">Tally History</div>
                    <span class="mono text-xs text-muted">${history.length} entries</span>
                </div>
                <div class="ledger-history">
                    ${history.length === 0 ? `<p class="p-5 text-xs text-muted text-center">No bench sessions recorded ${rangeLabel}.</p>` : history.map(l => {
                        const d = new Date(l.endedAt);
                        const when = `${getLocalFormattedDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                        const isDone = l.kind === 'complete' || l.completedTask;
                        return `
                        <div class="history-row">
                            <span class="mono text-muted">${when}</span>
                            <span class="mono history-dur">${l.kind === 'session' ? formatTimeHuman(l.durationSeconds) : '—'}</span>
                            <span class="history-title truncate">${esc(l.taskTitle || 'Bench session')}<span class="text-muted"> · ${esc(l.projectTitle || '')}</span></span>
                            ${isDone ? '<span class="mini-stamp">Tallied</span>' : (l.mode === 'studio' ? '<span class="tag tag-quiet">Studio</span>' : '<span></span>')}
                        </div>`;
                    }).join('')}
                </div>
            </section>
        `;
    },

    // --- Per-sheet Output Log -------------------------------------------------
    getOutputProject() {
        const roots = allProjects().filter(p => !p.parentId);
        let p = roots.find(r => r.id === this.outputProjectId);
        if (!p) {
            p = getRootProject(getActiveProject()) || roots[0] || null;
            this.outputProjectId = p ? p.id : null;
        }
        return p;
    },

    switchOutputProject(id) {
        this.outputProjectId = id;
        this.renderOutputLog();
        safeCreateIcons();
    },

    setOutputType(type) {
        const p = this.getOutputProject();
        if (!p) return;
        p.progression.type = type;
        saveStateLocally();
        this.renderOutputLog();
        safeCreateIcons();
    },

    renderOutputLog() {
        const mount = document.getElementById('ledger-output');
        if (!mount) return;
        const p = this.getOutputProject();
        if (!p) { mount.innerHTML = ''; return; }
        const roots = allProjects().filter(x => !x.parentId);
        const type = p.progression.type;
        const tab = (id, label) => `<button class="seg-btn ${type === id ? 'is-active' : ''}" onclick="Ledger.setOutputType('${id}')">${label}</button>`;

        let body = '';
        if (type === 'metrics') body = this.metricsHTML(p);
        else if (type === 'gallery') body = this.galleryHTML(p);
        else body = `<p class="text-xs text-ink2 py-6 text-center">This sheet is measured by its cuts alone. Switch to Snapshots to record numbers (counts, ratings, milestones) or to Gallery for progress photos.</p>`;

        mount.innerHTML = `
            <section class="sheet p-4 space-y-4">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                        <div class="label-mono">Output Log</div>
                        <p class="text-xs text-ink2 mt-1">What the work produced, per sheet.</p>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                        <select class="field field-sm" onchange="Ledger.switchOutputProject(this.value)" aria-label="Sheet">
                            ${roots.map(r => `<option value="${r.id}" ${r.id === p.id ? 'selected' : ''}>${esc(r.title)}${r.completedAt ? ' (As-Built)' : r.isParked ? ' (Flat File)' : ''}</option>`).join('')}
                        </select>
                        <div class="seg">${tab('metrics', 'Snapshots')}${tab('gallery', 'Gallery')}${tab('binary', 'Cuts only')}</div>
                    </div>
                </div>
                ${body}
            </section>`;

        const varInput = document.getElementById('ledger-var-input');
        if (varInput) varInput.addEventListener('keydown', e => { if (e.key === 'Enter') Ledger.addVariable(); });
        const valInput = document.getElementById('ledger-entry-value');
        if (valInput) valInput.addEventListener('keydown', e => { if (e.key === 'Enter') Ledger.saveEntry(); });
    },

    metricsHTML(p) {
        const metrics = p.progression.metrics || [];
        const entries = p.progression.entries || [];
        return `
            <div class="space-y-2">
                <div class="label-mono">Tracked variables</div>
                <div class="flex flex-wrap gap-2 items-center">
                    ${metrics.map((m, i) => `<span class="chip">${esc(m)}<button class="chip-x" title="Remove variable" onclick="Ledger.removeVariable(${i})">×</button></span>`).join('')}
                    <span class="inline-flex gap-1.5">
                        <input id="ledger-var-input" class="field field-sm" placeholder="New variable, e.g. Boards cut" maxlength="60">
                        <button class="btn btn-sm" onclick="Ledger.addVariable()">Add</button>
                    </span>
                </div>
            </div>
            ${metrics.length ? `
            <div class="recessed p-3 grid grid-cols-1 sm:grid-cols-4 gap-2">
                <select id="ledger-entry-metric" class="field field-sm">${metrics.map(m => `<option>${esc(m)}</option>`).join('')}</select>
                <input id="ledger-entry-value" type="number" step="any" class="field field-sm mono" placeholder="Value">
                <input id="ledger-entry-notes" class="field field-sm" placeholder="Note (optional)" maxlength="140">
                <button class="btn btn-ink btn-sm" onclick="Ledger.saveEntry()">Record snapshot</button>
                <p id="ledger-entry-error" class="text-xs text-alert sm:col-span-4 hidden"></p>
            </div>` : ''}
            <div class="ledger-history max-h-72">
                ${entries.length === 0 ? `<p class="p-4 text-xs text-muted text-center">No snapshots recorded yet.</p>` : entries.slice().reverse().map(e => `
                    <div class="history-row">
                        <span class="mono text-muted">${esc(e.date)}</span>
                        <span class="mono history-dur text-ink">${esc(e.value)}</span>
                        <span class="history-title truncate">${esc(e.metric)}${e.notes ? `<span class="text-muted"> · ${esc(e.notes)}</span>` : ''}</span>
                        <button class="btn-icon btn-ghost" title="Delete snapshot" onclick="Ledger.deleteEntry('${e.id}')"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
                    </div>`).join('')}
            </div>`;
    },

    galleryHTML(p) {
        const gallery = p.progression.gallery || [];
        return `
            <div class="recessed p-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input id="ledger-art-title" class="field field-sm" placeholder="Title, e.g. Ledger board fit-up" maxlength="80">
                <input id="ledger-art-file" type="file" accept="image/*" class="field field-sm">
                <button class="btn btn-ink btn-sm" onclick="Ledger.uploadGalleryItem()">Compress &amp; add</button>
                <textarea id="ledger-art-notes" rows="2" class="field field-sm sm:col-span-3" placeholder="Notes, critique, lessons…"></textarea>
                <p id="ledger-art-error" class="text-xs text-alert sm:col-span-3 hidden"></p>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                ${gallery.length === 0 ? `<p class="sm:col-span-2 p-4 text-xs text-muted text-center">No reference photos yet. Images are compressed to 400×400 JPEG.</p>` : gallery.slice().reverse().map(g => `
                    <figure class="gallery-card">
                        <img src="${esc(g.imageUrl)}" alt="${esc(g.title)}">
                        <figcaption class="min-w-0 flex-1">
                            <div class="flex items-start justify-between gap-2">
                                <span class="text-sm font-semibold text-ink truncate">${esc(g.title)}</span>
                                <button class="btn-icon btn-ghost" title="Delete photo" onclick="Ledger.deleteGalleryItem('${g.id}')"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
                            </div>
                            <div class="mono text-xs text-muted">${esc(g.date)}</div>
                            <p class="text-xs text-ink2 mt-1 line-clamp-3">${esc(g.notes || '')}</p>
                        </figcaption>
                    </figure>`).join('')}
            </div>`;
    },

    addVariable() {
        const input = document.getElementById('ledger-var-input');
        const val = input ? input.value.trim() : '';
        if (!val) { if (input) input.focus(); return; }
        const p = this.getOutputProject();
        if (!p.progression.metrics.includes(val)) {
            p.progression.metrics.push(val);
            saveStateLocally();
        }
        this.renderOutputLog();
        safeCreateIcons();
        const again = document.getElementById('ledger-var-input');
        if (again) again.focus();
    },

    removeVariable(index) {
        const p = this.getOutputProject();
        const name = p.progression.metrics[index];
        p.progression.metrics.splice(index, 1);
        saveStateLocally();
        this.renderOutputLog();
        safeCreateIcons();
        UI.toast(`Removed variable “${name}”. Its snapshots stay in the log.`);
    },

    saveEntry() {
        const metric = document.getElementById('ledger-entry-metric')?.value;
        const raw = document.getElementById('ledger-entry-value')?.value;
        const notes = document.getElementById('ledger-entry-notes')?.value.trim() || '';
        const err = document.getElementById('ledger-entry-error');
        const value = parseFloat(raw);
        if (raw === '' || isNaN(value)) {
            if (err) { err.textContent = 'Enter a number for the snapshot value.'; err.classList.remove('hidden'); }
            return;
        }
        const p = this.getOutputProject();
        p.progression.entries.push({ id: 'pe-' + generateId(), date: getLocalFormattedDate(), metric, value, notes });
        saveStateLocally();
        this.renderOutputLog();
        safeCreateIcons();
        UI.toast(`Recorded ${metric}: ${value}`, { tone: 'ok' });
    },

    deleteEntry(id) {
        const p = this.getOutputProject();
        p.progression.entries = p.progression.entries.filter(e => e.id !== id);
        saveStateLocally();
        this.renderOutputLog();
        safeCreateIcons();
    },

    // Canvas compression: max 400x400 JPEG @ 0.7 keeps photos ~25 KB each.
    uploadGalleryItem() {
        const title = document.getElementById('ledger-art-title')?.value.trim() || 'Reference';
        const notes = document.getElementById('ledger-art-notes')?.value.trim() || '';
        const file = document.getElementById('ledger-art-file')?.files?.[0];
        const err = document.getElementById('ledger-art-error');
        if (!file) {
            if (err) { err.textContent = 'Choose an image to add.'; err.classList.remove('hidden'); }
            return;
        }
        const projectId = this.getOutputProject().id;
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const maxDim = 400;
                let { width, height } = img;
                if (width >= height && width > maxDim) { height = Math.round(height * maxDim / width); width = maxDim; }
                else if (height > maxDim) { width = Math.round(width * maxDim / height); height = maxDim; }
                const canvas = document.createElement('canvas');
                canvas.width = width; canvas.height = height;
                canvas.getContext('2d').drawImage(img, 0, 0, width, height);
                const p = findProject(projectId);
                if (!p) return;
                p.progression.gallery.push({ id: 'pg-' + generateId(), date: getLocalFormattedDate(), title, imageUrl: canvas.toDataURL('image/jpeg', 0.7), notes });
                saveStateLocally();
                Ledger.renderOutputLog();
                safeCreateIcons();
                UI.toast('Photo added to the Output Log', { tone: 'ok' });
            };
            img.onerror = () => UI.toast('That file could not be read as an image.', { tone: 'alert' });
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    },

    async deleteGalleryItem(id) {
        const ok = await UI.confirmAction({ title: 'Delete this photo?', body: 'The compressed image and its notes are removed from the Output Log.', confirmLabel: 'Delete photo', tone: 'alert' });
        if (!ok) return;
        const p = this.getOutputProject();
        p.progression.gallery = p.progression.gallery.filter(g => g.id !== id);
        saveStateLocally();
        this.renderOutputLog();
        safeCreateIcons();
    }
};
