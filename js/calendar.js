// ============================================================================
// Sectioncut Tally | Horizons (js/calendar.js)
// Calm schedule: due today, next 7 days, gentle recalibration and a month grid.
// ============================================================================

let calendarViewDate = new Date();

function changeCalendarProjectFilter(projectId) {
    appState.calendarSelectedProjectId = projectId === 'ALL' ? 'ALL' : projectId;
    saveStateLocally({ silent: true });
    renderCalendarView();
}

function syncCalendarProjectFilterUI() {
    const sel = document.getElementById('horizons-filter');
    if (!sel) return;
    const roots = allProjects().filter(p => !p.parentId && !p.completedAt && !p.isParked);
    let current = appState.calendarSelectedProjectId;
    if (!current || (current !== 'ALL' && !roots.some(r => r.id === current))) {
        const activeRoot = getRootProject(getActiveProject());
        current = activeRoot && roots.includes(activeRoot) ? activeRoot.id : 'ALL';
        appState.calendarSelectedProjectId = current;
    }
    sel.innerHTML = roots.map(r => `<option value="${r.id}" ${r.id === current ? 'selected' : ''}>${esc(r.title)}</option>`).join('')
        + `<option value="ALL" ${current === 'ALL' ? 'selected' : ''}>All active sheets</option>`;
}

function isInParkedSheet(proj) {
    const root = getRootProject(proj);
    return !root || root.isParked || !!root.completedAt;
}

function collectCalendarItems() {
    const filterId = appState.calendarSelectedProjectId;
    const items = [];
    allProjects().forEach(p => {
        if (isInParkedSheet(p)) return;
        const root = getRootProject(p);
        if (filterId && filterId !== 'ALL' && root.id !== filterId) return;
        if (p.deadline) items.push({ id: p.id, type: 'project', title: p.title, deadline: p.deadline, projectId: p.id, sheet: root.title, isCompleted: !!p.completedAt });
        (p.tasks || []).forEach(t => {
            if (t.deadline) items.push({ id: t.id, type: 'task', title: t.title, deadline: t.deadline, projectId: p.id, sheet: p.title, isCompleted: t.isCompleted });
        });
    });
    return items;
}

function renderCalendarView() {
    syncCalendarProjectFilterUI();
    renderTemporalHorizons();
    renderMonthlyGrid();
    safeCreateIcons();
}

function navigateCalendarMonth(direction) {
    calendarViewDate = new Date(calendarViewDate.getFullYear(), calendarViewDate.getMonth() + direction, 1);
    renderCalendarView();
}

function resetCalendarToToday() {
    calendarViewDate = new Date();
    renderCalendarView();
}

function renderTemporalHorizons() {
    const todayStr = getLocalFormattedDate();
    const weekStr = getLocalFormattedDate(new Date(Date.now() + 7 * 86400000));
    const open = collectCalendarItems().filter(i => !i.isCompleted);
    const today = open.filter(i => i.deadline === todayStr);
    const week = open.filter(i => i.deadline > todayStr && i.deadline <= weekStr).sort((a, b) => a.deadline.localeCompare(b.deadline));
    const recal = open.filter(i => i.deadline < todayStr).sort((a, b) => a.deadline.localeCompare(b.deadline));

    document.getElementById('horizon-count-today').textContent = today.length;
    document.getElementById('horizon-count-week').textContent = week.length;
    document.getElementById('horizon-count-recalibrate').textContent = recal.length;

    const itemBtn = (i, showDate) => `
        <button class="horizon-item" onclick="jumpToItem('${i.type}', '${i.id}', '${i.projectId}')">
            <span class="min-w-0"><span class="block truncate ${i.type === 'project' ? 'font-semibold' : ''}">${i.type === 'project' ? '◆ ' : ''}${esc(i.title)}</span><span class="block text-[10px] text-muted truncate">${esc(i.sheet)}</span></span>
            ${showDate ? `<span class="mono text-[10px] text-muted shrink-0">${esc(i.deadline.slice(5))}</span>` : ''}
        </button>`;

    document.getElementById('horizon-list-today').innerHTML = today.length
        ? today.map(i => itemBtn(i, false)).join('')
        : `<p class="text-xs text-muted py-1">Nothing due today.</p>`;
    document.getElementById('horizon-list-week').innerHTML = week.length
        ? week.map(i => itemBtn(i, true)).join('')
        : `<p class="text-xs text-muted py-1">Nothing scheduled in the next 7 days.</p>`;
    document.getElementById('horizon-list-recalibrate').innerHTML = recal.length
        ? recal.map(i => `
            <div class="recessed p-2 space-y-1.5" style="background: var(--surface-sheet)">
                <div class="flex items-center justify-between gap-2 text-xs">
                    <span class="truncate text-ink font-semibold">${esc(i.title)}</span>
                    <span class="mono text-[10px] text-ochre shrink-0">was ${esc(i.deadline.slice(5))}</span>
                </div>
                <div class="flex items-center gap-1.5">
                    <span class="text-[10px] text-muted mr-auto">Move to</span>
                    <button class="btn btn-sm" onclick="rescheduleItem('${i.type}', '${i.id}', '${i.projectId}', 1)">+1d</button>
                    <button class="btn btn-sm" onclick="rescheduleItem('${i.type}', '${i.id}', '${i.projectId}', 3)">+3d</button>
                    <button class="btn btn-sm" onclick="rescheduleItem('${i.type}', '${i.id}', '${i.projectId}', 7)">+1w</button>
                    <button class="btn btn-ghost btn-sm" onclick="rescheduleItem('${i.type}', '${i.id}', '${i.projectId}', null)" title="Remove the date">Clear</button>
                </div>
            </div>`).join('')
        : `<p class="text-xs text-muted py-1">No past dates. Nothing to recalibrate.</p>`;
}

function renderMonthlyGrid() {
    const year = calendarViewDate.getFullYear();
    const month = calendarViewDate.getMonth();
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    document.getElementById('horizons-month').textContent = `${monthNames[month]} ${year}`;
    const firstDay = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const todayStr = getLocalFormattedDate();

    const byDate = {};
    collectCalendarItems().forEach(i => { (byDate[i.deadline] = byDate[i.deadline] || []).push(i); });

    let html = '';
    for (let i = 0; i < firstDay; i++) html += `<div class="cal-cell is-pad"></div>`;
    for (let day = 1; day <= totalDays; day++) {
        const dStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const items = byDate[dStr] || [];
        html += `
            <div class="cal-cell ${dStr === todayStr ? 'is-today' : ''}">
                <div class="cal-daynum"><span>${day}</span>${items.length ? `<span>${items.length}</span>` : ''}</div>
                ${items.map(i => {
                    const cls = ['cal-item', i.type === 'project' ? 'is-project' : '', i.isCompleted ? 'is-done' : '', !i.isCompleted && dStr < todayStr ? 'is-overdue' : ''].join(' ');
                    return `<button class="${cls}" title="${esc(i.title)} · ${esc(i.sheet)}" onclick="jumpToItem('${i.type}', '${i.id}', '${i.projectId}')">${esc(i.title)}</button>`;
                }).join('')}
            </div>`;
    }
    const trailing = (7 - ((firstDay + totalDays) % 7)) % 7;
    for (let i = 0; i < trailing; i++) html += `<div class="cal-cell is-pad"></div>`;
    document.getElementById('horizons-grid').innerHTML = html;
}

function jumpToItem(type, id, projectId) {
    let targetId = projectId;
    if (type === 'project') {
        const leaves = getLeafProjects(id);
        targetId = (leaves.find(l => (l.tasks || []).some(t => !t.isCompleted)) || leaves[0] || findProject(id) || {}).id;
    }
    const p = findProject(targetId);
    if (!p) return;
    appState.activeProjectId = p.id;
    if (type === 'task') {
        p.activeTaskId = id;
    } else if (!p.activeTaskId) {
        const next = (p.tasks || []).find(t => !t.isCompleted);
        p.activeTaskId = next ? next.id : null;
    }
    const root = getRootProject(p);
    const phase = getPhaseOf(p);
    if (root && phase) root.activePhaseId = phase.id;
    saveStateLocally();
    enterOperatorMode();
}

// Recalibration pushes a past-due date forward from TODAY, so "+1d" on a 10-day-old
// item lands on tomorrow instead of staying overdue. Future dates move from themselves.
function rescheduleItem(type, id, projectId, addDays) {
    const target = type === 'project' ? findProject(id) : findTask(projectId, id);
    if (!target) return;
    if (addDays === null) {
        target.deadline = '';
    } else {
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const original = parseLocalDate(target.deadline);
        const base = original && original > today ? original : today;
        const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + addDays);
        target.deadline = getLocalFormattedDate(next);
    }
    saveStateLocally();
    renderCalendarView();
    UI.toast(target.deadline ? `Moved to ${target.deadline}` : 'Date cleared', { tone: 'ok' });
}
