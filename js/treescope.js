// ============================================================================
// Sectioncut Tally | Whole project tree (js/treescope.js)
// Project → phases → sections → tasks → small steps. Opened from Plan, under More.
// Inline planning everywhere (no native dialogs); colours come from theme tokens.
// ============================================================================

const TreeScopeEngine = {
    isFitScreen: typeof window === 'undefined' || window.innerWidth >= 900, // phones start in scroll mode
    columnLayout: [],        // e.g. [[phaseA], [phaseB, phaseC]]
    combiningSubId: null,
    activeProjectId: null,   // project shown in Plan
    isFullscreen: false,
    currentDepth: '3',
    overrides: {},           // per-node open/closed overrides on top of the depth filter
    addingTrackFor: null,
    renamingId: null,

    getActiveProjectObj() {
        let root = findProject(this.activeProjectId);
        if (!root || root.parentId) {
            root = getActiveRoot() || allProjects().find(p => !p.parentId) || null;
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
        PlanView.phaseId = null;
        PlanView.openTaskId = null;
        PlanView.render();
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
        if (!name) { if (input) input.focus(); return; }
        this.createPhase(name);
        input.value = '';
        this.render();
        input.focus();
    },

    createPhase(name) {
        const root = this.getActiveProjectObj();
        const isFirst = getChildren(root.id).length === 0;
        const phase = makeProject(name, root.id);
        const moved = isFirst ? this.moveTasks(root, phase) : 0;
        appState.projects.push(phase);
        saveStateLocally();
        if (moved) UI.toast(`Moved ${moved} existing task${moved === 1 ? '' : 's'} into “${name}”`);
        return phase;
    },

    // Tasks live at the lowest level, so the first child takes over its parent's tasks.
    moveTasks(from, to) {
        to.tasks = from.tasks;
        to.activeTaskId = from.activeTaskId;
        from.tasks = [];
        from.activeTaskId = null;
        if (appState.activeProjectId === from.id) appState.activeProjectId = to.id;
        return to.tasks.length;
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
        if (!name) { if (input) input.focus(); return; }
        if (!this.createTrack(subId, name)) return;
        this.render();
        const again = document.getElementById(`ts-add-track-${subId}`);
        if (again) again.focus();
    },

    createTrack(phaseId, name) {
        const phase = findProject(phaseId);
        if (!phase) return null;
        if (getProjectDepth(phaseId) >= 2) { UI.toast(`A ${L.section.toLowerCase()} can't be split further.`, { tone: 'warn' }); return null; }
        const isFirst = getChildren(phaseId).length === 0;
        const track = makeProject(name, phaseId);
        const moved = isFirst ? this.moveTasks(phase, track) : 0;
        appState.projects.push(track);
        saveStateLocally();
        if (moved) UI.toast(`Moved ${moved} task${moved === 1 ? '' : 's'} into “${name}”`);
        return track;
    },

    addTaskToContainer(containerId) {
        const input = document.getElementById(`ts-add-input-${containerId}`);
        const typeSel = document.getElementById(`ts-add-type-${containerId}`);
        const title = input ? input.value.trim() : '';
        const container = findProject(containerId);
        if (!container) return;
        if (!title) { if (input) input.focus(); return; }
        const task = makeTask(title, { readiness: typeSel ? typeSel.value : 'slice' });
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
            body: `This removes the ${getProjectDepth(id) === 1 ? L.phase.toLowerCase() : L.section.toLowerCase()} and its ${cuts} task${cuts === 1 ? '' : 's'}. Time you already logged stays in Progress.`,
            confirmLabel: 'Delete',
            tone: 'alert'
        });
        if (!ok) return;
        const ids = new Set([id, ...desc.map(d => d.id)]);
        if (isPlaying && ids.has(appState.activeTimerSession.projectId)) pauseTimer({});
        appState.projects = appState.projects.filter(p => !ids.has(p.id));
        const root = this.getActiveProjectObj();
        if (root && ids.has(root.activePhaseId)) root.activePhaseId = null;
        if (!findProject(appState.activeProjectId)) appState.activeProjectId = root ? root.id : null;
        saveStateLocally();
        PlanView.render();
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
        const root = getRootProject(findProject(projectId));
        if (!root) return;
        if (root.isParked || root.completedAt) {
            UI.toast('Bring this project back first, from More.', { tone: 'warn', duration: 4500 });
            return;
        }
        activateTask(projectId, taskId);
        enterOperatorMode();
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
        if (!root) return;

        const subs = getChildren(root.id);
        const container = document.createElement('div');
        container.className = `ts-columns-container ${this.isFitScreen ? 'fit-screen' : 'scroll-mode'}`;
        container.id = 'tsBoardContainer';

        if (subs.length === 0) {
            container.innerHTML = `
                <div class="ts-board-column" style="flex:1;max-width:620px;margin:0 auto">
                    <div class="ts-tile">
                        <div class="ts-tile-header" style="cursor:default">
                            <div class="min-w-0"><div class="ts-phase-title">${esc(root.title)}</div></div>
                            <span class="ts-count">${root.tasks.length} task${root.tasks.length === 1 ? "" : "s"}</span>
                        </div>
                        <div class="ts-tile-body">
                            <p class="text-xs text-muted">Single-track sheet. Add a ${L.phase.toLowerCase()} above to split it up.</p>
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
                    <div class="ts-phase-index">${L.phase} ${index + 1} · <span class="mono">${done}/${count}</span></div>
                    ${this.renamingId === sub.id
                        ? `<input id="ts-rename-${sub.id}" class="field field-sm" value="${esc(sub.title)}" maxlength="80" onkeydown="TreeScopeEngine.renameKey(event, '${sub.id}')" onblur="TreeScopeEngine.commitRename('${sub.id}')" onclick="event.stopPropagation()">`
                        : `<div class="ts-phase-title" title="${esc(sub.title)}" ondblclick="TreeScopeEngine.startRename('${sub.id}', event)">${esc(sub.title)}</div>`}
                </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
                <button class="ts-mini-btn ${isActive ? 'is-active' : ''}" onclick="TreeScopeEngine.setActivePhase('${sub.id}', event)" title="${isActive ? 'Active phase (click to clear)' : 'Mark as the active phase'}">${isActive ? '● Active' : '○'}</button>
                <button class="ts-mini-btn" onclick="TreeScopeEngine.startAddTrack('${sub.id}', event)" title="Add a ${L.section.toLowerCase()}">+ ${L.section}</button>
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
                    <input id="ts-add-track-${sub.id}" class="field" placeholder="Name the ${L.section.toLowerCase()}…" maxlength="80" data-enter="TreeScopeEngine.addTrack('${sub.id}')" data-escape="TreeScopeEngine.startAddTrack('${sub.id}')">
                    <button class="btn btn-sm" onclick="TreeScopeEngine.addTrack('${sub.id}')">Add</button>
                </div>`;
        }
        if (tracks.length === 0) {
            if (this.isOpen(sub.id + ':cuts', 3)) {
                html += this.taskListHTML(sub.tasks, sub.id) + this.adderHTML(sub.id);
            } else {
                html += `<button class="ts-tree-row w-full text-left text-xs text-muted" onclick="TreeScopeEngine.toggleNode('${sub.id}:cuts', 3, event)">${sub.tasks.length} tasks · show</button>`;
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
                            <button class="ts-mini-btn" onclick="TreeScopeEngine.startRename('${track.id}', event)" title="Rename">✎</button>
                            <button class="ts-mini-btn" onclick="TreeScopeEngine.deleteNode('${track.id}', event)" title="Delete">×</button>
                        </div>
                        <div class="ts-tree-children" ${tOpen ? '' : 'style="display:none"'}>
                            ${this.taskListHTML(track.tasks, track.id)}
                            ${this.adderHTML(track.id)}
                        </div>
                    </div>`;
            });
            if (sub.tasks.length) {
                html += `<div class="label-mono mt-1">Other tasks</div>${this.taskListHTML(sub.tasks, sub.id)}`;
            }
        }
        body.innerHTML = html;
        tile.appendChild(body);
        return tile;
    },

    adderHTML(containerId) {
        return `
            <div class="inline-adder" onclick="event.stopPropagation()">
                <input id="ts-add-input-${containerId}" class="field" placeholder="Add a task…" maxlength="200" data-enter="TreeScopeEngine.addTaskToContainer('${containerId}')">
                <select id="ts-add-type-${containerId}" class="field" aria-label="${L.readiness}" title="${L.readiness}">
                    <option value="slice">⚡</option>
                    <option value="spike">🔍</option>
                    <option value="boulder">🐘</option>
                </select>
                <button class="btn btn-sm" onclick="TreeScopeEngine.addTaskToContainer('${containerId}')">Add</button>
            </div>`;
    },

    taskListHTML(tasks, containerId) {
        if (!tasks || tasks.length === 0) return `<div class="text-[11px] text-muted italic px-1 py-1">No tasks yet.</div>`;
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
                            ${isDial ? `<span class="tag tag-slice">${L.currentTask}</span>` : ''}
                            ${!t.isCompleted ? `
                                <button class="ts-mini-btn ${t.isOnDeck ? 'is-pinned' : ''}" onclick="toggleTaskOnDeck('${containerId}', '${t.id}', event)" title="${t.isOnDeck ? 'Remove from Next up' : 'Add to Next up'}">★</button>
                                <button class="ts-mini-btn" onclick="event.stopPropagation(); openTaskSlicerModal('${containerId}', '${t.id}')" title="${L.sliceIt}">✂</button>
                                <button class="ts-mini-btn" onclick="TreeScopeEngine.focusTask('${containerId}', '${t.id}', event)" title="${L.workOnThis}">▶</button>
                            ` : '<span class="mini-stamp">Done</span>'}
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
        const tag = r => r.completedAt ? ' (finished)' : r.isParked ? ' (parked)' : '';
        const rank = r => r.slotRole === 'headliner' ? 0 : r.slotRole === 'copilot' ? 1 : r.isParked ? 2 : 3;
        roots.sort((a, b) => rank(a) - rank(b));
        select.innerHTML = roots.map(r => `<option value="${r.id}" ${r.id === this.activeProjectId ? 'selected' : ''}>${esc(r.title)}${tag(r)}</option>`).join('');
    },

    toggleFitScreen() {
        this.isFitScreen = !this.isFitScreen;
        this.render();
    },

    toggleFullscreen() {
        const container = document.getElementById('view-plan-container');
        if (!container) return;
        this.isFullscreen = !this.isFullscreen;
        container.classList.toggle('board-fullscreen', this.isFullscreen);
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
        if (this.combiningSubId) UI.toast('Now click the column to stack it into.');
        this.render();
    }
};

window.TreeScopeEngine = TreeScopeEngine;
