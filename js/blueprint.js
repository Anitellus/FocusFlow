// ============================================================================
// Sectioncut Tally | Blueprint Import & Export (js/blueprint.js)
// Two-stage LLM prompts, a Markdown/JSON parser and a Markdown exporter.
// ============================================================================

const BlueprintEngine = {
    // Stage 1: diagnostic interview
    copyArchitectPrompt() {
        const text = `Act as a calm project architect helping me plan work in Sectioncut Tally, a single-task workbench built for ADHD-friendly execution.

My project vision:
[Paste your raw idea, brain dump, or goal here]

Reality check:
- Weekly focus runway: [e.g. 90 min on weekdays, 3 h on weekends]
- Target timeframe: [e.g. 30 days]
- Friction points: [e.g. starting, perfectionism, getting lost in details]

How Sectioncut Tally structures work:
- Project → ${L.phases} → ${L.sections} → Tasks → ${L.steps.toLowerCase()}
- Every task gets a size tag:
  ${L.ready} = small, clear, can start right now (ideally under 60 min)
  ${L.spike} = unclear how to begin; a 20-minute box whose only goal is clarity
  ${L.boulder} = too big to start; must be split into smaller tasks first
- Time limits are optional.

Do NOT write the breakdown yet. First ask me 3–4 short diagnostic questions about:
1. The bare-minimum deliverable (definition of done).
2. Tools or methods I am committed to vs. still exploring.
3. The biggest unknown that could cause paralysis (good 🔍 candidates).
4. How many ${L.phases.toLowerCase()} and ${L.sections.toLowerCase()} the plan really needs.

Keep it conversational and brief.`;
        this.copyToClipboard(text, 'btn-copy-architect', 'Planning questions copied');
    },

    // Stage 2: formatter
    copyFormatterPrompt() {
        const text = `Format our agreed plan as a Sectioncut Tally Markdown blueprint, exactly in this shape:

# Project Title [YYYY-MM-DD]
Goal: One sentence on what finished looks like
Context: Background, boundaries, scope limits

## ${L.phase} Title [YYYY-MM-DD]
Context: What this part covers

### ${L.section} Title
- ⚡ Task title (25m) [YYYY-MM-DD]
  Notes on what done looks like, or links, on indented plain lines.
  * Small step of 5 minutes or less
  * Another small step
- 🔍 Research the unknown (20m)
- 🐘 Big piece that still needs splitting

Rules:
1. Start every task line with ⚡, 🔍 or 🐘.
2. Durations in parentheses are optional: (25m), (1h 15m), (90s), (05:30) or ( ___m ) for no limit.
3. Tasks live under ## or ### headings. A ## heading may hold tasks directly when it has no ### headings.
4. Indented plain lines under a task become its notes; indented * or - bullets become small steps.
5. Dates in [YYYY-MM-DD] are optional.
Return only the Markdown.`;
        this.copyToClipboard(text, 'btn-copy-formatter', 'Format request copied');
    },

    copyToClipboard(text, buttonId, successMessage) {
        const notify = () => {
            const btn = document.getElementById(buttonId);
            if (btn) {
                const original = btn.innerHTML;
                btn.innerHTML = `<i data-lucide="check" class="w-3.5 h-3.5"></i> ${esc(successMessage)}`;
                safeCreateIcons();
                setTimeout(() => { btn.innerHTML = original; safeCreateIcons(); }, 2200);
            }
            UI.toast(successMessage, { tone: 'ok' });
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(notify).catch(() => this.fallbackCopy(text, notify));
        } else {
            this.fallbackCopy(text, notify);
        }
    },

    fallbackCopy(text, callback) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        if (ok) callback();
        else UI.toast('Copy failed. Select the text manually and copy it.', { tone: 'alert' });
    },

    openModal() {
        const active = TreeScopeEngine.getActiveProjectObj();
        this.nestInto = active ? active.id : null;
        const depth = active ? getProjectDepth(active.id) : 0;
        const sel = document.getElementById('blueprint-target');
        sel.innerHTML = `<option value="root">A new project</option>`
            + (active && depth < 2 ? `<option value="nest">Inside “${esc(active.title)}” (as ${(depth === 0 ? L.phases : L.sections).toLowerCase()})</option>` : '');
        document.getElementById('blueprint-input').value = '';
        this.showError('');
        UI.openModal('blueprint-modal');
    },

    closeModal() {
        UI.closeModal('blueprint-modal');
    },

    showError(msg) {
        const el = document.getElementById('blueprint-error');
        if (!el) return;
        el.textContent = msg;
        el.classList.toggle('hidden', !msg);
    },

    executeImport() {
        const raw = document.getElementById('blueprint-input').value.trim();
        const mode = document.getElementById('blueprint-target').value || 'root';
        if (!raw) { this.showError('Paste your plan first.'); return; }

        const snapshot = JSON.stringify(appState.projects);
        let created = [];
        try {
            created = (raw.startsWith('{') || raw.startsWith('[')) ? this.parseJSON(raw, mode) : this.parseMarkdown(raw, mode);
        } catch (err) {
            appState.projects = JSON.parse(snapshot);
            this.showError('Could not import: ' + err.message);
            return;
        }
        if (created.length === 0) {
            appState.projects = JSON.parse(snapshot);
            this.showError('No plan found in that text. Headings should start with #, ## or ### and tasks with "- ".');
            return;
        }

        enforceProjectSlotLimits();
        const roots = created.filter(p => !p.parentId);
        const filed = roots.filter(p => p.isParked);
        const firstLive = created.find(p => p.tasks.length && !isInParkedProject(p));
        if (firstLive) appState.activeProjectId = firstLive.id;
        const cuts = created.reduce((a, p) => a + p.tasks.length, 0);
        saveStateLocally();
        this.closeModal();
        UI.toast(`Imported ${cuts} task${cuts === 1 ? '' : 's'}`, { tone: 'ok', duration: 4000 });
        if (filed.length) UI.toast(`${filed.map(f => `“${f.title}”`).join(', ')} parked, because you already have two active projects.`, { tone: 'warn', duration: 6000 });
        if (roots[0] && !roots[0].isParked) TreeScopeEngine.switchProject(roots[0].id);
        else if (firstLive) TreeScopeEngine.switchProject(getRootProject(firstLive).id);
        switchView(roots.length && filed.length === roots.length ? 'parked' : 'plan');
    },

    // --- Markdown parser ------------------------------------------------------
    parseMarkdown(text, targetMode) {
        const lines = text.split(/\r?\n/);
        const active = findProject(this.nestInto);
        const baseParentId = (targetMode === 'nest' && active) ? active.id : null;
        const baseDepth = baseParentId ? getProjectDepth(baseParentId) + 1 : 0;
        if (baseDepth > 2) throw new Error("That part of the plan can't be split further.");

        // levels[d] = the container at absolute depth d (0 = project, 1 = phase, 2 = section)
        const levels = [null, null, null];
        if (baseParentId) {
            let node = findProject(baseParentId);
            for (let d = baseDepth - 1; d >= 0 && node; d--) { levels[d] = node; node = findProject(node.parentId); }
        }
        let container = baseParentId ? findProject(baseParentId) : null;
        let task = null;
        const created = [];

        const openHeading = (hashes, rest) => {
            const absDepth = Math.min(2, baseDepth + hashes - 1);
            const { title, deadline } = this.extractTitleAndMeta(rest);
            const parent = absDepth === 0 ? null : (levels[absDepth - 1] || levels.slice(0, absDepth).reverse().find(Boolean) || null);
            if (absDepth > 0 && !parent) {
                // A ## with no # above it: create a project for it.
                const implicit = this.createProject('Imported plan', null);
                created.push(implicit);
                levels[0] = implicit;
                return openHeading(hashes, rest);
            }
            const proj = this.createProject(title, parent ? parent.id : null, deadline);
            created.push(proj);
            levels[absDepth] = proj;
            for (let d = absDepth + 1; d < 3; d++) levels[d] = null;
            container = proj;
            task = null;
        };

        lines.forEach(rawLine => {
            const indented = /^(\s{2,}|\t+)/.test(rawLine);
            const line = rawLine.trim();
            if (!line || /^-{3,}$/.test(line)) return;
            const heading = line.match(/^(#{1,3})\s+(.*)$/);
            if (heading) { openHeading(heading[1].length, heading[2]); return; }
            if (/^goal:/i.test(line)) { if (container) container.goal = line.replace(/^goal:\s*/i, ''); return; }
            if (/^context:/i.test(line)) {
                const c = line.replace(/^context:\s*/i, '');
                if (container) container.notes = container.notes ? `${container.notes}\n${c}` : c;
                return;
            }
            const bullet = /^[-*]\s+/.test(line);
            if (indented && task && bullet) {
                task.microSteps.push({ id: 'ms-' + generateId(), title: line.replace(/^[-*]\s+/, ''), isCompleted: false });
                return;
            }
            if (indented && task) {
                task.notes = task.notes ? `${task.notes}\n${line}` : line;
                return;
            }
            if (bullet) {
                if (!container) {
                    container = this.createProject('Imported plan', baseParentId);
                    created.push(container);
                    levels[baseDepth] = container;
                }
                const meta = this.extractTaskMeta(line.replace(/^[-*]\s+/, ''));
                task = makeTask(meta.title, { readiness: meta.readiness, estimatedTime: meta.seconds || (meta.readiness === 'spike' ? 1200 : 0), deadline: meta.deadline, notes: meta.notes });
                container.tasks.push(task);
                if (!container.activeTaskId) container.activeTaskId = task.id;
                return;
            }
            if (container && !task) container.notes = container.notes ? `${container.notes}\n${line}` : line;
        });
        return created;
    },

    // --- JSON parser (root → children → children, each with tasks) ---------------
    parseJSON(jsonText, targetMode) {
        const data = JSON.parse(jsonText);
        const active = findProject(this.nestInto);
        const baseParentId = (targetMode === 'nest' && active) ? active.id : null;
        const baseDepth = baseParentId ? getProjectDepth(baseParentId) + 1 : 0;
        const created = [];
        const build = (item, parentId, depth) => {
            if (!item || typeof item !== 'object') return;
            if (depth > 2) throw new Error(`“${item.title || 'Item'}” is nested too deep. Use three levels at most.`);
            const proj = this.createProject(item.title || 'Imported plan', parentId, item.deadline, item.goal);
            if (item.notes || item.context) proj.notes = String(item.notes || item.context);
            created.push(proj);
            (Array.isArray(item.tasks) ? item.tasks : []).forEach(t => {
                const meta = typeof t === 'string' ? this.extractTaskMeta(t) : null;
                const title = meta ? meta.title : (t.title || 'Untitled task');
                const readiness = meta ? meta.readiness : (READINESS_IDS.includes(t.readiness) ? t.readiness : this.readinessFromText(String(t.title || '')).readiness);
                const task = makeTask(meta ? title : this.readinessFromText(title).title, {
                    readiness,
                    estimatedTime: meta ? meta.seconds : this.parseDurationToSeconds(t.estimatedTime || t.duration || t.minutes || 0),
                    deadline: (t && t.deadline) || '',
                    notes: (t && t.notes) || '',
                    microSteps: Array.isArray(t.microSteps) ? t.microSteps.map(m => ({ id: 'ms-' + generateId(), title: String(m.title || m), isCompleted: false })) : []
                });
                proj.tasks.push(task);
            });
            proj.activeTaskId = (proj.tasks[0] || {}).id || null;
            (Array.isArray(item.children) ? item.children : []).forEach(child => build(child, proj.id, depth + 1));
        };
        (Array.isArray(data) ? data : [data]).forEach(item => build(item, baseParentId, baseDepth));
        return created;
    },

    // --- Exporter ---------------------------------------------------------------
    exportCurrentWorkspaceToMarkdown() {
        const roots = allProjects().filter(p => !p.parentId);
        if (!roots.length) { UI.toast('No projects to copy.'); return; }
        let md = '';
        roots.forEach(root => {
            md += `# ${root.title}${root.deadline ? ` [${root.deadline}]` : ''}\n`;
            if (root.goal) md += `Goal: ${root.goal}\n`;
            if (root.notes) md += root.notes.split('\n').map(l => `Context: ${l}`).join('\n') + '\n';
            md += this.serializeTasksToMarkdown(root.tasks);
            getChildren(root.id).forEach(phase => {
                md += `\n## ${phase.title}${phase.deadline ? ` [${phase.deadline}]` : ''}\n`;
                if (phase.notes) md += phase.notes.split('\n').map(l => `Context: ${l}`).join('\n') + '\n';
                md += this.serializeTasksToMarkdown(phase.tasks);
                getChildren(phase.id).forEach(track => {
                    md += `\n### ${track.title}${track.deadline ? ` [${track.deadline}]` : ''}\n`;
                    if (track.notes) md += track.notes.split('\n').map(l => `Context: ${l}`).join('\n') + '\n';
                    md += this.serializeTasksToMarkdown(track.tasks);
                });
            });
            md += '\n---\n\n';
        });
        this.copyToClipboard(md, 'btn-export-blueprint', 'Projects copied as text');
    },

    serializeTasksToMarkdown(tasks) {
        let out = '';
        (tasks || []).forEach(t => {
            const icon = { slice: '⚡', spike: '🔍', boulder: '🐘' }[getTaskReadiness(t)];
            const dur = t.estimatedTime > 0 ? ` (${Math.round(t.estimatedTime / 60)}m)` : ' ( ___m )';
            out += `- ${icon} ${t.title}${dur}${t.deadline ? ` [${t.deadline}]` : ''}${t.isCompleted ? ' ✓' : ''}\n`;
            if (t.notes) t.notes.split('\n').forEach(l => { out += `  ${l}\n`; });
            (t.microSteps || []).forEach(m => { out += `  * ${m.title}\n`; });
        });
        return out;
    },

    // --- Helpers ------------------------------------------------------------------
    // New projects fill a free active slot, or wait in Parked.
    createProject(title, parentId = null, deadline = '', goal = '') {
        let extra = {};
        if (!parentId) {
            const active = getActiveRootProjects();
            const hasHead = active.some(p => p.slotRole === 'headliner');
            const hasCo = active.some(p => p.slotRole === 'copilot');
            if (!hasHead && active.length < 2) extra = { slotRole: 'headliner' };
            else if (!hasCo && active.length < 2) extra = { slotRole: 'copilot' };
            else extra = { isParked: true };
        }
        const proj = makeProject(title || 'Imported plan', parentId, Object.assign({ deadline: deadline || '', goal: goal || '' }, extra));
        appState.projects.push(proj);
        return proj;
    },

    readinessFromText(str) {
        let s = String(str || '').trim();
        let readiness = 'slice';
        const m = s.match(/^(⚡|🔍|🐘|\[(?:ready|slice|cut|spike|explore|boulder|overwhelming)\])\s*/i);
        if (m) {
            const tag = m[1].toLowerCase();
            if (tag === '🔍' || tag === '[spike]' || tag === '[explore]') readiness = 'spike';
            else if (tag === '🐘' || tag === '[boulder]' || tag === '[overwhelming]') readiness = 'boulder';
            s = s.slice(m[0].length);
        }
        return { readiness, title: s };
    },

    extractTitleAndMeta(str) {
        let title = str;
        let deadline = '';
        const m = str.match(/\[(\d{4}[-/]\d{2}[-/]\d{2})\]/);
        if (m) { deadline = m[1].replace(/\//g, '-'); title = title.replace(m[0], ''); }
        return { title: title.trim() || 'Untitled', deadline };
    },

    extractTaskMeta(rawStr) {
        const { readiness, title: afterTag } = this.readinessFromText(rawStr);
        let content = afterTag.replace(/\s*✓\s*$/, '');
        let notes = '', deadline = '', seconds = 0;
        const split = content.split(/\s+[—–]\s+|\s+--\s+/);
        if (split.length > 1) { content = split[0].trim(); notes = split.slice(1).join(' — ').trim(); }
        const dm = content.match(/\[(\d{4}[-/]\d{2}[-/]\d{2})\]/);
        if (dm) { deadline = dm[1].replace(/\//g, '-'); content = content.replace(dm[0], '').trim(); }
        const du = content.match(/\(([^)]+)\)\s*$/) || content.match(/\(([^)]*(?:\d|_)[^)]*)\)/);
        if (du) { seconds = this.parseDurationToSeconds(du[1]); content = content.replace(du[0], '').trim(); }
        const title = content.replace(/^[-–—:]\s*/, '').replace(/\s*[-–—:]$/, '').trim();
        return { title: title || 'Untitled task', seconds, deadline, notes, readiness };
    },

    parseDurationToSeconds(raw) {
        if (!raw) return 0;
        if (typeof raw === 'number') return Math.round(raw * 60);
        const str = String(raw).trim().toLowerCase();
        if (str.includes('_')) return 0;
        if (/^\d{1,3}:\d{2}$/.test(str)) { const [m, s] = str.split(':').map(Number); return m * 60 + s; }
        let total = 0;
        const h = str.match(/(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?/);
        const m = str.match(/(\d+(?:\.\d+)?)\s*m(?:in|ins|inutes?)?(?![a-z])/);
        const s = str.match(/(\d+)\s*s(?:ec|ecs|econds?)?(?![a-z])/);
        if (h) total += parseFloat(h[1]) * 3600;
        if (m) total += parseFloat(m[1]) * 60;
        if (s) total += parseInt(s[1], 10);
        if (!h && !m && !s) {
            const n = parseInt(str.replace(/[^\d]/g, ''), 10);
            if (!isNaN(n) && n > 0) total = n * 60;
        }
        return Math.round(total);
    }
};
