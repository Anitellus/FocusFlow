// ============================================================================
// Sectioncut Tally | Sectioncut Board (js/treescope.js)
// Root Sheet → Phases → Component Tracks → Cuts → Micro-steps.
// Inline planning everywhere (no native dialogs); colours come from theme tokens.
// ============================================================================

const TreeScopeEngine = {
    isFitScreen: typeof window === 'undefined' || window.innerWidth >= 900, // phones start in scroll mode
    columnLayout: [],        // e.g. [[phaseA], [phaseB, phaseC]]
    combiningSubId: null,
    activeProjectId: null,   // root sheet shown on the board
    isFullscreen: false,
    currentDepth: '3',
    overrides: {},           // per-node open/closed overrides on top of the depth filter
    addingTrackFor: null,
    renamingId: null,
    goalOpen: false,

    getActiveProjectObj() {
        let root = findProject(this.activeProjectId);
        if (!root || root.parentId) {
            root = getRootProject(getActiveProject()) || allProjects().find(p => !p.parentId) || null;
            this.activeProjectId = root ? root.id : null;
            this.initLayout();
        }
        return root;
    },

    switchProject(rootId) {
        this.activeProjectId = rootId;
        this.combiningSubId = null;
        this.addingTrackFor = null;
        this.renamingId = null;
        this.overrides = {};
        this.initLayout();
        this.render();
    },

    initLayout() {
        const subs = getChildren(this.activeProjectId);
        if (subs.length <= 3) { this.columnLayout = subs.map(s => [s.id]); return; }
        const half = Math.ceil(subs.length / 2);
        this.columnLayout = [];
        for (let i = 0; i < half; i++) {
            const col = [subs[i].id];
            if (i + half < subs.length) col.push(subs[i + half].id);
            this.columnLayout.push(col);
        }
    },

    // --- Inline planning --------------------------------------------------------
    addPhaseFromBar() {
        const input = document.getElementById('board-add-phase-input');
        const name = input ? input.value.trim() : '';
        const root = this.getActiveProjectObj();
        if (!root) return;
        if (!name) { if (input) input.focus(); return; }
        const phase = makeProject(name, root.id);
        let moved = 0;
        if (getChildren(root.id).length === 0 && root.tasks.length > 0) {
            phase.tasks = root.tasks;
            phase.activeTaskId = root.activeTaskId;
            moved = root.tasks.length;
            root.tasks = [];
            root.activeTaskId = null;
            if (appState.activeProjectId === root.id) appState.activeProjectId = phase.id;
        }
        appState.projects.push(phase);
        if (!root.activePhaseId) root.activePhaseId = phase.id;
        input.value = '';
        saveStateLocally();
        this.render();
        if (moved) UI.toast(`Moved ${moved} existing cut${moved === 1 ? '' : 's'} into “${name}”`);
        input.focus();
    },

    startAddTrack(subId, e) {
        if (e) e.stopPropagation();
        this.addingTrackFor = this.addingTrackFor === subId ? null : subId;
        this.overrides[subId] = true;
        this.render();
        const input = document.getElementById(`ts-add-track-${subId}`);
        if (input) input.focus();
    },

    addTrack(subId) {
        const input = document.getElementById(`ts-add-track-${subId}`);
        const name = input ? input.value.trim() : '';
        const sub = findProject(subId);
        if (!sub) return;
        if (!name) { if (input) input.focus(); return; }
        if (getProjectDepth(subId) >= 2) { UI.toast('Tracks are the deepest level: Sheet → Phase → Track.', { tone: 'warn' }); return; }
        const track = makeProject(name, sub.id);
        let moved = 0;
        if (getChildren(sub.id).length === 0 && sub.tasks.length > 0) {
            track.tasks = sub.tasks;
            track.activeTaskId = sub.activeTaskId;
            moved = sub.tasks.length;
            sub.tasks = [];
            sub.activeTaskId = null;
            if (appState.activeProjectId === sub.id) appState.activeProjectId = track.id;
        }
        appState.projects.push(track);
        saveStateLocally();
        this.render();
        if (moved) UI.toast(`Moved ${moved} cut${moved === 1 ? '' : 's'} into track “${name}”`);
        const again = document.getElementById(`ts-add-track-${subId}`);
        if (again) again.focus();
    },

    addTaskToContainer(containerId) {
        const input = document.getElementById(`ts-add-input-${containerId}`);
        const typeSel = document.getElementById(`ts-add-type-${containerId}`);
        const title = input ? input.value.trim() : '';
        const container = findProject(containerId);
        if (!container) return;
        if (!title) { if (input) input.focus(); return; }
        const root = getRootProject(container);
        const railFull = root ? getOnDeckTasksForRoot(root.id).length >= 3 : true;
        const task = makeTask(title, { readiness: typeSel ? typeSel.value : 'slice', isOnDeck: !railFull });
        container.tasks.push(task);
        if (!container.activeTaskId) container.activeTaskId = task.id;
        saveStateLocally();
        this.render();
        const again = document.getElementById(`ts-add-input-${containerId}`);
        if (again) again.focus();
    },

    setActivePhase(subId, e) {
        if (e) e.stopPropagation();
        const root = this.getActiveProjectObj();
        if (!root) return;
        root.activePhaseId = root.activePhaseId === subId ? null : subId;
        if (root.activePhaseId && getRootProject(getActiveProject()) === root) {
            const leaves = getLeafProjects(subId);
            const pick = leaves.find(l => (l.tasks || []).some(t => !t.isCompleted)) || leaves[0];
            if (pick) appState.activeProjectId = pick.id;
        }
        saveStateLocally();
        this.render();
    },

    startRename(id, e) {
        if (e) e.stopPropagation();
        this.renamingId = id;
        this.render();
        const input = document.getElementById(`ts-rename-${id}`);
        if (input) { input.focus(); input.select(); }
    },

    commitRename(id) {
        if (this.renamingId !== id) return;
        const input = document.getElementById(`ts-rename-${id}`);
        const node = findProject(id);
        const val = input ? input.value.trim() : '';
        this.renamingId = null;
        if (node && val && val !== node.title) { node.title = val; saveStateLocally(); }
        this.render();
    },

    cancelRename() {
        this.renamingId = null;
        this.render();
    },

    renameKey(e, id) {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); this.commitRename(id); }
        if (e.key === 'Escape') { e.preventDefault(); this.cancelRename(); }
    },

    async deleteNode(id, e) {
        if (e) e.stopPropagation();
        const node = findProject(id);
        if (!node) return;
        const desc = getAllDescendants(id);
        const cuts = [node, ...desc].reduce((a, p) => a + (p.tasks || []).length, 0);
        const ok = await UI.confirmAction({
            title: `Delete “${node.title}”?`,
            body: `Removes this ${getProjectDepth(id) === 1 ? 'phase' : 'track'}${desc.length ? ` with ${desc.length} track${desc.length === 1 ? '' : 's'}` : ''} and ${cuts} cut${cuts === 1 ? '' : 's'}. Logged time stays in the Tally Ledger.`,
            confirmLabel: 'Delete',
            tone: 'alert'
        });
        if (!ok) return;
        const ids = new Set([id, ...desc.map(d => d.id)]);
        if (isPlaying && ids.has(appState.activeTimerSession.projectId)) pauseTimer({});
        appState.projects = appState.projects.filter(p => !ids.has(p.id));
        const root = this.getActiveProjectObj();
        if (root && ids.has(root.activePhaseId)) root.activePhaseId = null;
        if (!findProject(appState.activeProjectId)) appState.activeProjectId = root ? (getLeafProjects(root.id)[0] || root).id : null;
        saveStateLocally();
        this.render();
    },

    toggleMicroStep(projectId, taskId, stepId, isChecked) {
        const task = findTask(projectId, taskId);
        const step = task ? task.microSteps.find(m => m.id === stepId) : null;
        if (!step) return;
        step.isCompleted = isChecked;
        saveStateLocally();
    },

    focusTask(projectId, taskId, e) {
        if (e) e.stopPropagation();
        if (this.isFullscreen) this.toggleFullscreen();
        const p = findProject(projectId);
        if (!p) return;
        appState.activeProjectId = projectId;
        p.activeTaskId = taskId;
        const root = getRootProject(p);
        const phase = getPhaseOf(p);
        if (root && phase) root.activePhaseId = phase.id;
        if (root && (root.isParked || root.completedAt)) {
            UI.toast('That sheet is in the Flat File. Promote it in the Vault to work on it.', { tone: 'warn', duration: 4500 });
            saveStateLocally();
            return;
        }
        saveStateLocally();
        enterOperatorMode();
    },

    toggleGoal() {
        this.goalOpen = !this.goalOpen;
        this.render();
    },

    // --- Visibility ---------------------------------------------------------
    isOpen(id, level) {
        if (Object.prototype.hasOwnProperty.call(this.overrides, id)) return this.overrides[id];
        return Number(this.currentDepth) >= level;
    },

    toggleNode(id, level, e) {
        if (e) e.stopPropagation();
        this.overrides[id] = !this.isOpen(id, level);
        this.render();
    },

    applyDepthFilter(depth) {
        this.currentDepth = String(depth);
        this.overrides = {};
        this.render();
    },

    // --- Rendering ------------------------------------------------------------
    render() {
        const stage = document.getElementById('board-stage');
        const root = this.getActiveProjectObj();
        if (!stage) return;
        this.populateProjectSelector();
        const depthSel = document.getElementById('board-depth-select');
        if (depthSel) depthSel.value = this.currentDepth;
        if (!root) {
            stage.innerHTML = `<div class="empty-note">No sheets yet. Create one in the Flat File Vault.</div>`;
            return;
        }
        const pill = document.getElementById('board-rail-pill');
        if (pill) pill.textContent = `★ Rail ${getOnDeckTasksForRoot(root.id).length}/3`;
        const goalPanel = document.getElementById('board-goal-panel');
        if (goalPanel) {
            goalPanel.classList.toggle('hidden', !this.goalOpen);
            goalPanel.innerHTML = `<span class="label-mono">North Star · </span>${esc(root.goal || 'No North Star set. Add one with the gear on the Operator Sheet GPS card.')}`;
        }
        this.updateFitScreenUI();

        const subs = getChildren(root.id);
        const container = document.createElement('div');
        container.className = `ts-columns-container ${this.isFitScreen ? 'fit-screen' : 'scroll-mode'} ${root.activePhaseId ? 'board-has-active' : ''}`;
        container.id = 'tsBoardContainer';

        if (subs.length === 0) {
            container.innerHTML = `
                <div class="ts-board-column" style="flex:1;max-width:620px;margin:0 auto">
                    <div class="ts-tile">
                        <div class="ts-tile-header" style="cursor:default">
                            <div class="min-w-0"><div class="ts-phase-index">ROOT SHEET</div><div class="ts-phase-title">${esc(root.title)}</div></div>
                            <span class="ts-count">${root.tasks.length} cuts</span>
                        </div>
                        <div class="ts-tile-body">
                            <p class="text-xs text-muted">Single-track sheet. Add a phase in the bar above to split it into stages; these cuts move into the first phase.</p>
                            ${this.taskListHTML(root.tasks, root.id)}
                            ${this.adderHTML(root.id)}
                        </div>
                    </div>
                </div>`;
            stage.innerHTML = '';
            stage.appendChild(container);
            this.bindInlineKeys(stage);
            safeCreateIcons();
            return;
        }

        const valid = new Set(subs.map(s => s.id));
        this.columnLayout = this.columnLayout.map(col => col.filter(id => valid.has(id))).filter(col => col.length);
        const placed = new Set(this.columnLayout.flat());
        subs.forEach(s => { if (!placed.has(s.id)) this.columnLayout.push([s.id]); });

        this.columnLayout.forEach((colIds, colIndex) => {
            const col = document.createElement('div');
            col.className = 'ts-board-column';
            col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('drop-target'); });
            col.addEventListener('dragleave', () => col.classList.remove('drop-target'));
            col.addEventListener('drop', e => {
                e.preventDefault();
                col.classList.remove('drop-target');
                const id = e.dataTransfer.getData('text/plain');
                if (id) TreeScopeEngine.moveSubProjectToColumn(id, colIndex);
            });
            col.addEventListener('click', () => {
                if (TreeScopeEngine.combiningSubId) {
                    TreeScopeEngine.moveSubProjectToColumn(TreeScopeEngine.combiningSubId, colIndex);
                    TreeScopeEngine.combiningSubId = null;
                }
            });
            colIds.forEach(subId => {
                const sub = subs.find(s => s.id === subId);
                if (sub) col.appendChild(this.phaseTile(sub, subs.indexOf(sub), root, colIds.length > 1));
            });
            container.appendChild(col);
        });

        stage.innerHTML = '';
        stage.appendChild(container);
        this.bindInlineKeys(stage);
        safeCreateIcons();
    },

    phaseTile(sub, index, root, isStacked) {
        const tracks = getChildren(sub.id);
        const isActive = root.activePhaseId === sub.id;
        const count = [sub, ...tracks].reduce((a, p) => a + (p.tasks || []).length, 0);
        const done = [sub, ...tracks].reduce((a, p) => a + (p.tasks || []).filter(t => t.isCompleted).length, 0);
        const open = this.isOpen(sub.id, 2);

        const tile = document.createElement('div');
        tile.className = `ts-tile ${isActive ? 'is-active-phase' : ''} ${this.combiningSubId === sub.id ? 'combine-source' : ''}`;
        const header = document.createElement('div');
        header.className = 'ts-tile-header';
        header.draggable = this.renamingId !== sub.id;
        header.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', sub.id); tile.style.opacity = '0.5'; });
        header.addEventListener('dragend', () => { tile.style.opacity = '1'; });
        header.innerHTML = `
            <div class="flex items-center gap-2 min-w-0">
                <span class="ts-caret ${open ? '' : 'is-closed'}" role="button" tabindex="0" onclick="TreeScopeEngine.toggleNode('${sub.id}', 2, event)" aria-label="Toggle phase">▼</span>
                <div class="min-w-0">
                    <div class="ts-phase-index">PHASE ${phaseIndexLabel(index)} · <span class="mono">${done}/${count}</span></div>
                    ${this.renamingId === sub.id
                        ? `<input id="ts-rename-${sub.id}" class="field field-sm" value="${esc(sub.title)}" maxlength="80" onkeydown="TreeScopeEngine.renameKey(event, '${sub.id}')" onblur="TreeScopeEngine.commitRename('${sub.id}')" onclick="event.stopPropagation()">`
                        : `<div class="ts-phase-title" title="${esc(sub.title)}" ondblclick="TreeScopeEngine.startRename('${sub.id}', event)">${esc(sub.title)}</div>`}
                </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
                <button class="ts-mini-btn ${isActive ? 'is-active' : ''}" onclick="TreeScopeEngine.setActivePhase('${sub.id}', event)" title="${isActive ? 'Active phase (click to clear)' : 'Mark as the active phase'}">${isActive ? '● Active' : '○'}</button>
                <button class="ts-mini-btn" onclick="TreeScopeEngine.startAddTrack('${sub.id}', event)" title="Add a component track">+ Track</button>
                <button class="ts-mini-btn" onclick="TreeScopeEngine.startRename('${sub.id}', event)" title="Rename phase">✎</button>
                <button class="ts-mini-btn" onclick="${isStacked ? `TreeScopeEngine.separateSubProject('${sub.id}', event)` : `TreeScopeEngine.startCombine('${sub.id}', event)`}" title="${isStacked ? 'Give this phase its own column' : 'Stack under another column (then click a column)'}">${isStacked ? '⤢' : '⤓'}</button>
                <button class="ts-mini-btn" onclick="TreeScopeEngine.deleteNode('${sub.id}', event)" title="Delete phase">×</button>
            </div>`;
        tile.appendChild(header);

        const body = document.createElement('div');
        body.className = 'ts-tile-body';
        if (!open) body.style.display = 'none';
        let html = '';
        if (this.addingTrackFor === sub.id) {
            html += `
                <div class="inline-adder" style="border-top:0;margin-top:0;padding-top:0" onclick="event.stopPropagation()">
                    <input id="ts-add-track-${sub.id}" class="field" placeholder="New track name…" maxlength="80" data-enter="TreeScopeEngine.addTrack('${sub.id}')" data-escape="TreeScopeEngine.startAddTrack('${sub.id}')">
                    <button class="btn btn-sm" onclick="TreeScopeEngine.addTrack('${sub.id}')">Add track</button>
                </div>`;
        }
        if (tracks.length === 0) {
            if (this.isOpen(sub.id + ':cuts', 3)) {
                html += this.taskListHTML(sub.tasks, sub.id) + this.adderHTML(sub.id);
            } else {
                html += `<button class="ts-tree-row w-full text-left text-xs text-muted" onclick="TreeScopeEngine.toggleNode('${sub.id}:cuts', 3, event)">${sub.tasks.length} cuts · show</button>`;
            }
        } else {
            tracks.forEach(track => {
                const tOpen = this.isOpen(track.id, 3);
                const left = track.tasks.filter(t => !t.isCompleted).length;
                html += `
                    <div class="ts-comp-node">
                        <div class="ts-tree-row" onclick="TreeScopeEngine.toggleNode('${track.id}', 3, event)">
                            <span class="ts-caret ${tOpen ? '' : 'is-closed'}">▼</span>
                            ${this.renamingId === track.id
                                ? `<input id="ts-rename-${track.id}" class="field field-sm" value="${esc(track.title)}" maxlength="80" onkeydown="TreeScopeEngine.renameKey(event, '${track.id}')" onblur="TreeScopeEngine.commitRename('${track.id}')" onclick="event.stopPropagation()">`
                                : `<span class="ts-track-title" title="${esc(track.title)}">${esc(track.title)}</span>`}
                            <span class="ts-count ml-auto">${left} open</span>
                            <button class="ts-mini-btn" onclick="TreeScopeEngine.startRename('${track.id}', event)" title="Rename track">✎</button>
                            <button class="ts-mini-btn" onclick="TreeScopeEngine.deleteNode('${track.id}', event)" title="Delete track">×</button>
                        </div>
                        <div class="ts-tree-children" ${tOpen ? '' : 'style="display:none"'}>
                            ${this.taskListHTML(track.tasks, track.id)}
                            ${this.adderHTML(track.id)}
                        </div>
                    </div>`;
            });
            if (sub.tasks.length) {
                html += `<div class="label-mono mt-1">Loose cuts in this phase</div>${this.taskListHTML(sub.tasks, sub.id)}`;
            }
        }
        body.innerHTML = html;
        tile.appendChild(body);
        return tile;
    },

    adderHTML(containerId) {
        return `
            <div class="inline-adder" onclick="event.stopPropagation()">
                <input id="ts-add-input-${containerId}" class="field" placeholder="+ Add cut…" maxlength="200" data-enter="TreeScopeEngine.addTaskToContainer('${containerId}')">
                <select id="ts-add-type-${containerId}" class="field" aria-label="Readiness" title="Readiness">
                    <option value="slice">⚡</option>
                    <option value="spike">🔍</option>
                    <option value="boulder">🐘</option>
                </select>
                <button class="btn btn-sm" onclick="TreeScopeEngine.addTaskToContainer('${containerId}')">Add</button>
            </div>`;
    },

    taskListHTML(tasks, containerId) {
        if (!tasks || tasks.length === 0) return `<div class="text-[11px] text-muted italic px-1 py-1">No cuts yet.</div>`;
        const activeTask = getActiveTask();
        return tasks.map(t => {
            const icon = { slice: '⚡', spike: '🔍', boulder: '🐘' }[getTaskReadiness(t)];
            const hasDetail = (t.microSteps || []).length > 0 || (t.notes || '').trim();
            const open = hasDetail && this.isOpen(t.id, 4);
            const isDial = activeTask && activeTask.id === t.id;
            return `
                <div class="ts-task-node">
                    <div class="ts-tree-row" onclick="${hasDetail ? `TreeScopeEngine.toggleNode('${t.id}', 4, event)` : 'event.stopPropagation()'}">
                        <span class="ts-caret ${open ? '' : 'is-closed'}" style="${hasDetail ? '' : 'visibility:hidden'}">▼</span>
                        <span class="ts-task-title ${t.isCompleted ? 'is-done' : ''}" title="${esc(t.title)}">${icon} ${esc(t.title)}</span>
                        <span class="flex items-center gap-1 ml-auto shrink-0">
                            ${isDial ? '<span class="tag tag-slice" title="On the Drafting Dial">dial</span>' : ''}
                            ${!t.isCompleted ? `
                                <button class="ts-mini-btn ${t.isOnDeck ? 'is-pinned' : ''}" onclick="toggleTaskOnDeck('${containerId}', '${t.id}', event)" title="${t.isOnDeck ? 'Unpin from the Front Rail' : 'Pin to the Front Rail (max 3)'}">★</button>
                                <button class="ts-mini-btn" onclick="event.stopPropagation(); openTaskSlicerModal('${containerId}', '${t.id}')" title="Slice It">✂</button>
                                <button class="ts-mini-btn" onclick="TreeScopeEngine.focusTask('${containerId}', '${t.id}', event)" title="Load onto the Drafting Dial">🎯</button>
                            ` : '<span class="mini-stamp">Tallied</span>'}
                        </span>
                    </div>
                    ${open ? `
                    <div class="ts-tree-children">
                        ${(t.notes || '').trim() ? `<div class="ts-note">${esc(t.notes)}</div>` : ''}
                        ${(t.microSteps || []).map(m => `
                            <label class="ts-microtask-item ${m.isCompleted ? 'checked' : ''}" onclick="event.stopPropagation()">
                                <input type="checkbox" class="check" ${m.isCompleted ? 'checked' : ''} onchange="TreeScopeEngine.toggleMicroStep('${containerId}', '${t.id}', '${m.id}', this.checked); this.parentElement.classList.toggle('checked', this.checked)">
                                <span>${esc(m.title)}</span>
                            </label>`).join('')}
                    </div>` : ''}
                </div>`;
        }).join('');
    },

    bindInlineKeys(scope) {
        scope.querySelectorAll('[data-enter]').forEach(input => {
            input.addEventListener('keydown', e => {
                if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); new Function(input.dataset.enter)(); }
                if (e.key === 'Escape' && input.dataset.escape) { e.preventDefault(); e.stopPropagation(); new Function(input.dataset.escape)(); }
            });
        });
    },

    populateProjectSelector() {
        const select = document.getElementById('board-project-select');
        if (!select) return;
        const roots = allProjects().filter(p => !p.parentId);
        const tag = r => r.slotRole === 'headliner' ? ' ★ Headliner' : r.slotRole === 'copilot' ? ' · Co-Pilot' : r.completedAt ? ' (As-Built)' : r.isParked ? ' (Flat File)' : '';
        select.innerHTML = roots.map(r => `<option value="${r.id}" ${r.id === this.activeProjectId ? 'selected' : ''}>${esc(r.title)}${tag(r)}</option>`).join('');
    },

    toggleFitScreen() {
        this.isFitScreen = !this.isFitScreen;
        this.render();
    },

    updateFitScreenUI() {
        const btn = document.getElementById('board-fit-btn');
        if (btn) {
            btn.textContent = this.isFitScreen ? 'Fit ●' : 'Scroll';
            btn.title = this.isFitScreen ? 'Columns fit the screen (click to scroll horizontally)' : 'Columns scroll horizontally (click to fit)';
        }
    },

    toggleFullscreen() {
        const container = document.getElementById('view-board-container');
        if (!container) return;
        this.isFullscreen = !this.isFullscreen;
        container.classList.toggle('board-fullscreen', this.isFullscreen);
        const icon = document.getElementById('board-fs-icon');
        if (icon) { icon.setAttribute('data-lucide', this.isFullscreen ? 'minimize-2' : 'maximize-2'); safeCreateIcons(); }
    },

    autoStackColumns() {
        const subs = getChildren(this.activeProjectId);
        const half = Math.ceil(subs.length / 2);
        this.columnLayout = [];
        for (let i = 0; i < half; i++) {
            const col = [subs[i].id];
            if (i + half < subs.length) col.push(subs[i + half].id);
            this.columnLayout.push(col);
        }
        this.render();
    },

    resetLayout() {
        this.combiningSubId = null;
        this.columnLayout = getChildren(this.activeProjectId).map(s => [s.id]);
        this.render();
    },

    moveSubProjectToColumn(subId, targetColIndex) {
        const target = this.columnLayout[targetColIndex];
        this.columnLayout = this.columnLayout.map(col => col.filter(id => id !== subId));
        if (target) target.push(subId); else this.columnLayout.push([subId]);
        this.columnLayout = this.columnLayout.filter(col => col.length);
        this.render();
    },

    separateSubProject(subId, e) {
        if (e) e.stopPropagation();
        this.columnLayout = this.columnLayout.map(col => col.filter(id => id !== subId)).filter(col => col.length);
        this.columnLayout.push([subId]);
        this.render();
    },

    startCombine(subId, e) {
        if (e) e.stopPropagation();
        this.combiningSubId = this.combiningSubId === subId ? null : subId;
        if (this.combiningSubId) UI.toast('Now click the column to stack this phase into.');
        this.render();
    }
};

window.TreeScopeEngine = TreeScopeEngine;
