// ============================================================================
// Sectioncut Tally | Plan (js/plan.js)
// One project and one phase at a time. The whole tree (treescope.js) and the
// less common actions live in the More menu. The calendar is the second pane.
// ============================================================================

const PlanView = {
    pane: 'tasks',        // 'tasks' | 'calendar'
    wholeTree: false,
    phaseId: null,
    openTaskId: null,     // the task whose details are expanded
    adding: null,         // 'phase' | 'section'
    renamingId: null,
    showDone: false,

    root() { return TreeScopeEngine.getActiveProjectObj(); },

    // Opening Architect starts from whatever is on the stopwatch.
    followCurrentTask() {
        const root = getActiveRoot();
        if (!root) return;
        if (TreeScopeEngine.activeProjectId !== root.id) {
            TreeScopeEngine.activeProjectId = root.id;
            TreeScopeEngine.initLayout();
        }
        const phase = getPhaseOf(getActiveProject());
        this.phaseId = phase ? phase.id : null;
        this.openTaskId = null;
        this.adding = null;
    },

    currentPhase(root) {
        const phases = getChildren(root.id);
        return phases.find(p => p.id === this.phaseId)
            || phases.find(p => p.id === root.activePhaseId)
            || phases.find(p => projectScope(p.id).some(x => openTasksIn(x).length))
            || phases[0] || null;
    },

    setPane(pane) {
        this.pane = pane;
        if (pane === 'calendar' && TreeScopeEngine.isFullscreen) TreeScopeEngine.toggleFullscreen();
        this.render();
    },

    setWholeTree(on) {
        this.wholeTree = on;
        this.pane = 'tasks';
        if (!on && TreeScopeEngine.isFullscreen) TreeScopeEngine.toggleFullscreen();
        UI.closePopovers();
        this.render();
    },

    showPhase(id) {
        this.phaseId = id;
        this.openTaskId = null;
        this.adding = null;
        this.render();
    },

    // --- Rendering ------------------------------------------------------------
    render() {
        const root = this.root();
        TreeScopeEngine.populateProjectSelector();
        const tree = this.wholeTree && this.pane === 'tasks' && !!root;
        const show = (id, on) => document.getElementById(id).classList.toggle('hidden', !on);
        show('plan-tasks', this.pane === 'tasks' && !tree);
        show('board-stage', tree);
        show('plan-calendar', this.pane === 'calendar');
        show('board-tree-bar', tree);
        show('board-project-select', !!root && this.pane === 'tasks');
        document.querySelectorAll('[data-pane]').forEach(b => b.classList.toggle('is-active', b.dataset.pane === this.pane));
        if (this.pane === 'calendar') renderCalendarView();
        else if (tree) TreeScopeEngine.render();
        else this.renderPhase(root);
        safeCreateIcons();
    },

    renderPhase(root) {
        const mount = document.getElementById('plan-tasks');
        if (!root) {
            mount.innerHTML = `
                <div class="sheet start-card">
                    <h1 class="start-title">No projects yet</h1>
                    <p class="start-text">Name a project and one small task to begin.</p>
                    <div class="start-actions"><button class="btn btn-cut btn-xl" onclick="openStart('project')">Start here <i data-lucide="arrow-right" class="w-5 h-5"></i></button></div>
                </div>`;
            return;
        }
        const phases = getChildren(root.id);
        const phase = this.currentPhase(root);
        const st = projectStats(root);
        const place = root.completedAt ? 'Finished' : root.isParked ? 'Parked' : roleName(root.slotRole);
        const strip = phases.map((p, i) => {
            const tasks = projectScope(p.id).flatMap(x => x.tasks || []);
            const done = tasks.length > 0 && tasks.every(t => t.isCompleted);
            return `<button class="phase-node ${p === phase ? 'current' : done ? 'done' : ''}" onclick="PlanView.showPhase('${p.id}')" title="${esc(p.title)}"><span>${i + 1}</span><span>${esc(p.title)}${done ? ' ✓' : ''}</span></button>`;
        }).join('<span class="phase-link"></span>');

        mount.innerHTML = `
            <div class="plan-head">
                <div class="min-w-0">
                    <div class="label-mono">${place}</div>
                    <h1 class="view-title truncate">${esc(root.title)}</h1>
                    ${root.goal ? `<p class="view-sub">${esc(root.goal)}</p>` : ''}
                </div>
                <span class="mono text-xs text-muted shrink-0">${st.done} of ${st.total} tasks done</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
                ${phases.length ? `<div class="phase-rail">${strip}</div>` : ''}
                ${this.adding === 'phase'
                    ? `<input id="plan-add-phase" class="field field-sm" style="width:190px" placeholder="Name the ${L.phase.toLowerCase()}…" maxlength="80" data-enter="PlanView.addPhase()" data-escape="PlanView.stopAdding()"><button class="btn btn-sm" onclick="PlanView.addPhase()">Add</button>`
                    : `<button class="btn btn-ghost btn-sm" onclick="PlanView.startAdding('phase')">+ ${phases.length ? L.phase : `Split into ${L.phases.toLowerCase()}`}</button>`}
            </div>
            <section class="sheet plan-card">${phase ? this.phaseHTML(phase) : this.listHTML(root)}</section>`;
        TreeScopeEngine.bindInlineKeys(mount);
    },

    titleHTML(node, cls) {
        return this.renamingId === node.id
            ? `<input id="plan-rename" class="field field-sm" value="${esc(node.title)}" maxlength="80" data-enter="PlanView.commitRename()" data-escape="PlanView.stopRename()" onblur="PlanView.commitRename()">`
            : `<h2 class="${cls} truncate">${esc(node.title)}</h2>`;
    },

    nodeActions(node, kind) {
        return `
            <span class="flex items-center shrink-0">
                <button class="btn-icon" onclick="PlanView.startRename('${node.id}')" title="Rename ${kind}" aria-label="Rename ${esc(node.title)}"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
                <button class="btn-icon" onclick="TreeScopeEngine.deleteNode('${node.id}')" title="Delete ${kind}" aria-label="Delete ${esc(node.title)}"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
            </span>`;
    },

    phaseHTML(phase) {
        const sections = getChildren(phase.id);
        const loose = phase.tasks || [];
        const addSection = this.adding === 'section'
            ? `<div class="flex gap-2 mt-4"><input id="plan-add-section" class="field field-sm" placeholder="Name the ${L.section.toLowerCase()}…" maxlength="80" data-enter="PlanView.addSection('${phase.id}')" data-escape="PlanView.stopAdding()"><button class="btn btn-sm" onclick="PlanView.addSection('${phase.id}')">Add</button></div>`
            : `<button class="btn btn-ghost btn-sm mt-3" onclick="PlanView.startAdding('section')">+ ${L.section}</button>`;
        return `
            <div class="flex items-center justify-between gap-3 mb-2">${this.titleHTML(phase, 'plan-phase-title')}${this.nodeActions(phase, L.phase.toLowerCase())}</div>
            ${sections.length === 0 ? this.listHTML(phase) : `
                ${loose.length ? this.listHTML(phase) : ''}
                ${sections.map(s => `
                    <div class="plan-section">
                        <div class="flex items-center justify-between gap-3">${this.titleHTML(s, 'plan-section-title')}${this.nodeActions(s, L.section.toLowerCase())}</div>
                        ${this.listHTML(s)}
                    </div>`).join('')}`}
            ${addSection}`;
    },

    listHTML(node) {
        const open = openTasksIn(node);
        const done = (node.tasks || []).filter(t => t.isCompleted);
        return `
            <div class="space-y-1.5">${open.map(t => this.taskHTML(node, t)).join('')}</div>
            <div class="flex gap-2 mt-2">
                <input id="plan-add-${node.id}" class="field" placeholder="Add a task…" aria-label="Add a task to ${esc(node.title)}" maxlength="200" data-enter="PlanView.addTask('${node.id}')">
                <button class="btn" onclick="PlanView.addTask('${node.id}')">Add</button>
            </div>
            ${done.length ? `
                <button class="drawer-toggle mt-1" aria-expanded="${this.showDone}" onclick="PlanView.toggleDone()"><span>${done.length} done</span><i data-lucide="chevron-down" class="chev w-3.5 h-3.5"></i></button>
                ${this.showDone ? `<div class="space-y-1.5">${done.map(t => `
                    <div class="cut-row is-done">
                        <input type="checkbox" class="check" checked onchange="toggleTaskDone('${node.id}', '${t.id}')" aria-label="Reopen ${esc(t.title)}">
                        <span class="cut-title flex-1">${esc(t.title)}</span>
                        <span class="mono text-[10px] text-muted">${formatTimeHuman(t.actualTime)}</span>
                    </div>`).join('')}</div>` : ''}` : ''}`;
    },

    taskHTML(node, t) {
        const root = getRootProject(node);
        const active = !root.isParked && !root.completedAt;
        const kind = getTaskReadiness(t);
        const isOpen = this.openTaskId === t.id;
        const current = getActiveTask();
        const steps = t.microSteps || [];
        const meta = [
            t.actualTime > 0 ? `${formatTimeHuman(t.actualTime)} so far` : '',
            t.deadline ? `due ${t.deadline}` : '',
            steps.length ? `${steps.filter(s => s.isCompleted).length}/${steps.length} steps` : ''
        ].filter(Boolean).join(' · ');
        return `
            <div class="plan-task ${isOpen ? 'is-open' : ''}">
                <div class="plan-task-row">
                    <input type="checkbox" class="check" onchange="toggleTaskDone('${node.id}', '${t.id}')" aria-label="Mark ${esc(t.title)} done">
                    <button class="plan-task-main" aria-expanded="${isOpen}" onclick="PlanView.toggleTask('${t.id}')">
                        <span class="plan-task-title" id="plan-title-${t.id}">${esc(t.title)}</span>
                        ${meta ? `<span class="plan-task-meta">${esc(meta)}</span>` : ''}
                    </button>
                    ${kind !== 'slice' ? readinessTagHTML(t, true) : ''}
                    ${active ? `
                        <button class="btn-icon pin-btn ${t.isOnDeck ? 'is-pinned' : ''}" onclick="toggleTaskOnDeck('${node.id}', '${t.id}', event)" title="${t.isOnDeck ? 'Remove from Next up' : 'Add to Next up'}" aria-label="${t.isOnDeck ? 'Remove from Next up' : 'Add to Next up'}" aria-pressed="${t.isOnDeck}">★</button>
                        <button class="btn btn-sm" onclick="TreeScopeEngine.focusTask('${node.id}', '${t.id}')">${current && current.id === t.id ? 'Current task' : 'Work on this'}</button>` : ''}
                </div>
                ${isOpen ? this.taskEditorHTML(node, t) : ''}
            </div>`;
    },

    taskEditorHTML(node, t) {
        const at = `'${node.id}', '${t.id}'`;
        const opt = (id, label) => `<option value="${id}" ${getTaskReadiness(t) === id ? 'selected' : ''}>${label}</option>`;
        return `
            <div class="plan-task-edit">
                <label><span class="label-mono field-label">Task</span><input class="field" value="${esc(t.title)}" maxlength="200" oninput="PlanView.edit(${at}, 'title', this.value)"></label>
                <label><span class="label-mono field-label">${L.taskNotes}</span><textarea rows="2" class="field" oninput="PlanView.edit(${at}, 'notes', this.value)">${esc(t.notes)}</textarea></label>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label><span class="label-mono field-label">${L.readiness}</span><select class="field" onchange="PlanView.setKind(${at}, this.value)">${opt('slice', L.ready)}${opt('spike', L.spike)}${opt('boulder', L.boulder)}</select></label>
                    <label><span class="label-mono field-label">${L.timeBox}</span><input type="number" min="0" max="999" class="field mono" placeholder="${L.openFlow}" value="${t.estimatedTime > 0 ? Math.round(t.estimatedTime / 60) : ''}" oninput="PlanView.edit(${at}, 'minutes', this.value)"></label>
                    <label><span class="label-mono field-label">${L.dueDate}</span><input type="date" class="field mono" value="${esc(t.deadline)}" onchange="PlanView.edit(${at}, 'deadline', this.value)"></label>
                </div>
                ${(t.microSteps || []).map(m => `
                    <label class="ts-microtask-item ${m.isCompleted ? 'checked' : ''}">
                        <input type="checkbox" class="check" ${m.isCompleted ? 'checked' : ''} onchange="TreeScopeEngine.toggleMicroStep(${at}, '${m.id}', this.checked); this.parentElement.classList.toggle('checked', this.checked)">
                        <span>${esc(m.title)}</span>
                    </label>`).join('')}
                <div class="flex justify-between gap-2">
                    <button class="btn btn-sm" onclick="openTaskSlicerModal(${at})"><i data-lucide="scissors" class="w-3.5 h-3.5"></i> ${L.sliceIt}</button>
                    <button class="btn btn-ghost btn-sm" onclick="deleteTask(${at})"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete</button>
                </div>
            </div>`;
    },

    // --- Editing ----------------------------------------------------------------
    toggleTask(id) {
        this.openTaskId = this.openTaskId === id ? null : id;
        this.render();
    },

    toggleDone() {
        this.showDone = !this.showDone;
        this.render();
    },

    // Saves as you type, without redrawing under the cursor.
    edit(projectId, taskId, field, value) {
        const t = findTask(projectId, taskId);
        if (!t) return;
        if (field === 'minutes') { setTaskMinutes(t, value); return; }
        if (field === 'title') {
            if (!value.trim()) return;
            t.title = value.trim();
            document.getElementById(`plan-title-${taskId}`).textContent = t.title;
        } else {
            t[field] = value;
        }
        clearTimeout(this._saveTimer);
        this._saveTimer = setTimeout(() => saveStateLocally(), 300);
    },

    setKind(projectId, taskId, kind) {
        const t = findTask(projectId, taskId);
        if (!t) return;
        setTaskReadiness(t, kind);
        saveStateLocally();
        this.render();
    },

    focusField(id) {
        const el = document.getElementById(id);
        if (el) el.focus();
    },

    addTask(nodeId) {
        const input = document.getElementById(`plan-add-${nodeId}`);
        const node = findProject(nodeId);
        const title = input.value.trim();
        if (!node || !title) { input.focus(); return; }
        node.tasks.push(makeTask(title));
        saveStateLocally();
        this.render();
        this.focusField(`plan-add-${nodeId}`);
    },

    startAdding(kind) {
        this.adding = kind;
        this.render();
        this.focusField(`plan-add-${kind}`);
    },

    stopAdding() {
        this.adding = null;
        this.render();
    },

    addPhase() {
        const name = document.getElementById('plan-add-phase').value.trim();
        if (!name) { this.stopAdding(); return; }
        const phase = TreeScopeEngine.createPhase(name);
        this.adding = null;
        this.phaseId = phase.id;
        this.render();
        this.focusField(`plan-add-${phase.id}`);
    },

    addSection(phaseId) {
        const name = document.getElementById('plan-add-section').value.trim();
        if (!name) { this.stopAdding(); return; }
        const section = TreeScopeEngine.createTrack(phaseId, name);
        this.adding = null;
        this.render();
        if (section) this.focusField(`plan-add-${section.id}`);
    },

    startRename(id) {
        this.renamingId = id;
        this.render();
        const input = document.getElementById('plan-rename');
        input.focus();
        input.select();
    },

    stopRename() {
        this.renamingId = null;
        this.render();
    },

    // The redraw waits a moment so a click that ended the edit still lands.
    commitRename() {
        const input = document.getElementById('plan-rename');
        const node = findProject(this.renamingId);
        if (!input || !node) return;
        this.renamingId = null;
        const name = input.value.trim();
        if (name && name !== node.title) { node.title = name; saveStateLocally(); }
        setTimeout(() => { if (!this.renamingId) this.render(); }, 150);
    },

    // --- More menu --------------------------------------------------------------
    renderMore() {
        const root = this.root();
        const active = root && !root.isParked && !root.completedAt;
        const T = 'TreeScopeEngine';
        const item = (icon, label, action, keepOpen) => `<button class="menu-item" onclick="${keepOpen ? '' : 'UI.closePopovers(); '}${action}"><i data-lucide="${icon}" class="w-4 h-4"></i> ${label}</button>`;
        document.getElementById('plan-more').innerHTML = `
            ${root ? `
            <div class="label-mono menu-head">View</div>
            ${this.wholeTree
                ? item('panel-top', `One ${L.phase.toLowerCase()} at a time`, 'PlanView.setWholeTree(false)')
                : item('network', 'Whole project tree', 'PlanView.setWholeTree(true)')}
            ${this.wholeTree && this.pane === 'tasks' ? `
                <label class="menu-field"><span>Show</span>
                    <select class="field field-sm" onchange="${T}.applyDepthFilter(this.value)">
                        ${[['1', `${L.phases} only`], ['2', `+ ${L.sections}`], ['3', '+ Tasks'], ['4', '+ Notes and steps']].map(([v, n]) => `<option value="${v}" ${TreeScopeEngine.currentDepth === v ? 'selected' : ''}>${n}</option>`).join('')}
                    </select></label>
                ${item('columns-3', TreeScopeEngine.isFitScreen ? 'Scroll sideways' : 'Fit columns to screen', `${T}.toggleFitScreen()`)}
                ${item('rows-3', 'Stack columns in pairs', `${T}.autoStackColumns()`)}
                ${item('columns-2', `One column per ${L.phase.toLowerCase()}`, `${T}.resetLayout()`)}
                ${item(TreeScopeEngine.isFullscreen ? 'minimize-2' : 'maximize-2', TreeScopeEngine.isFullscreen ? 'Exit full screen' : 'Full screen', `${T}.toggleFullscreen()`)}` : ''}
            <div class="label-mono menu-head">This project</div>
            ${item('settings-2', 'Project settings', `openProjectSettingsModal('${root.id}')`)}
            ${active && getHeadlinerProject() && getCopilotProject() ? item('arrow-left-right', 'Swap the two active projects', 'swapSlotRoles()') : ''}
            ${active ? item('archive', 'Park this project', `parkRootProject('${root.id}')`) : ''}
            ${active ? item('check-check', 'Mark project finished', `finishProject('${root.id}')`) : ''}
            ${root.isParked ? item('undo-2', 'Bring back this project', `bringBackProject('${root.id}')`) : ''}` : ''}
            <div class="label-mono menu-head">Add</div>
            ${item('plus', 'New project', "openStart('project')")}
            ${item('file-input', L.importPlan, 'BlueprintEngine.openModal()')}`;
    }
};
