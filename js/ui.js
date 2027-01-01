// ============================================================================
// Sectioncut Tally | Notices, Modals & Tally Stamp (js/ui.js)
// In-page notices and dialogs: the app never uses native browser popups.
// ============================================================================

const UI = {
    modalStack: [],

    // --- Ink-stamped notice toast ---
    toast(message, opts = {}) {
        const stack = document.getElementById('toast-stack');
        if (!stack) { console.info(message); return; }
        const tone = opts.tone || 'ink';
        const el = document.createElement('div');
        el.className = `toast toast-${tone}`;
        el.setAttribute('role', tone === 'alert' ? 'alert' : 'status');
        el.innerHTML = `<span class="toast-mark" aria-hidden="true"></span><span class="toast-text">${esc(message)}</span>`;
        stack.appendChild(el);
        requestAnimationFrame(() => el.classList.add('is-in'));
        const close = () => {
            el.classList.remove('is-in');
            setTimeout(() => el.remove(), 260);
        };
        el.addEventListener('click', close);
        setTimeout(close, opts.duration || 3200);
        while (stack.children.length > 4) stack.firstElementChild.remove();
    },

    // --- Generic modal plumbing ---
    openModal(id) {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.remove('hidden');
        el.classList.add('is-open');
        this.modalStack = this.modalStack.filter(x => x !== id);
        this.modalStack.push(id);
        const focusTarget = el.querySelector('[data-autofocus]');
        if (focusTarget) setTimeout(() => focusTarget.focus(), 30);
        safeCreateIcons();
    },

    closeModal(id) {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.add('hidden');
        el.classList.remove('is-open');
        this.modalStack = this.modalStack.filter(x => x !== id);
        if (typeof CloudSync !== 'undefined') setTimeout(() => CloudSync.flushPending(), 50);
    },

    isOpen(id) {
        const el = document.getElementById(id);
        return !!el && el.classList.contains('is-open');
    },

    topModal() {
        for (let i = this.modalStack.length - 1; i >= 0; i--) {
            if (this.isOpen(this.modalStack[i])) return this.modalStack[i];
        }
        return null;
    },

    // Escape closes the topmost dismissible modal. Returns true if something closed.
    closeTopmost() {
        const id = this.topModal();
        if (!id) return false;
        const el = document.getElementById(id);
        if (el && el.hasAttribute('data-no-esc')) return true;
        const cancel = el && el.querySelector('[data-cancel]');
        if (cancel) cancel.click(); else this.closeModal(id);
        return true;
    },

    // --- Promise-based confirmation dialog ---
    confirmAction({ title, body = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'ink' }) {
        return new Promise(resolve => {
            const modal = document.getElementById('confirm-modal');
            if (!modal) { resolve(false); return; }
            document.getElementById('confirm-title').textContent = title || 'Are you sure?';
            document.getElementById('confirm-body').textContent = body;
            const ok = document.getElementById('confirm-ok');
            const cancel = document.getElementById('confirm-cancel');
            ok.textContent = confirmLabel;
            ok.className = `btn ${tone === 'alert' ? 'btn-alert' : 'btn-ink'}`;
            cancel.textContent = cancelLabel;
            const done = (val) => {
                ok.onclick = null; cancel.onclick = null;
                this.closeModal('confirm-modal');
                resolve(val);
            };
            ok.onclick = () => done(true);
            cancel.onclick = () => done(false);
            this.openModal('confirm-modal');
            setTimeout(() => ok.focus(), 40);
        });
    },

    // --- Promise-based multiple choice (used for sync conflicts) ---
    choose({ title, label = '', body = '', options = [], dismissible = true, cancelLabel = 'Decide later' }) {
        return new Promise(resolve => {
            const modal = document.getElementById('choice-modal');
            if (!modal) { resolve(null); return; }
            document.getElementById('choice-label').textContent = label;
            document.getElementById('choice-title').textContent = title;
            document.getElementById('choice-body').textContent = body;
            const list = document.getElementById('choice-options');
            const cancel = document.getElementById('choice-cancel');
            cancel.textContent = cancelLabel;
            cancel.classList.toggle('hidden', !dismissible);
            if (dismissible) modal.removeAttribute('data-no-esc'); else modal.setAttribute('data-no-esc', '');
            list.innerHTML = options.map((o, i) => `
                <button class="choice-option ${o.recommended ? 'is-recommended' : ''}" data-choice-index="${i}">
                    <span class="choice-label">${esc(o.label)}${o.recommended ? ' <span class="label-mono">Suggested</span>' : ''}</span>
                    <span class="choice-detail">${esc(o.detail || '')}</span>
                </button>`).join('');
            const done = (val) => {
                list.onclick = null; cancel.onclick = null;
                this.closeModal('choice-modal');
                resolve(val);
            };
            list.onclick = (e) => {
                const btn = e.target.closest('[data-choice-index]');
                if (btn) done(options[Number(btn.dataset.choiceIndex)].value);
            };
            cancel.onclick = () => done(null);
            this.openModal('choice-modal');
        });
    },

    // --- Tally Stamp: the completion mark ---
    stamp(mainText, subText = '') {
        const el = document.getElementById('tally-stamp');
        if (!el) return;
        el.querySelector('.stamp-main').textContent = mainText;
        el.querySelector('.stamp-sub').textContent = subText;
        el.classList.remove('is-stamping');
        void el.offsetWidth;
        el.classList.add('is-stamping');
        clearTimeout(this._stampTimer);
        this._stampTimer = setTimeout(() => el.classList.remove('is-stamping'), 2300);
    },

    // --- Popovers (theme, cloud, audio, studio drawer) ---
    togglePopover(id, e) {
        if (e) e.stopPropagation();
        const el = document.getElementById(id);
        if (!el) return;
        const willOpen = el.classList.contains('hidden');
        this.closePopovers(id);
        el.classList.toggle('hidden', !willOpen);
        if (willOpen) {
            if (typeof onPopoverOpen === 'function') onPopoverOpen(id);
            safeCreateIcons();
        }
    },

    closePopovers(exceptId) {
        let closed = false;
        document.querySelectorAll('.popover').forEach(p => {
            if (p.id !== exceptId && !p.classList.contains('hidden')) { p.classList.add('hidden'); closed = true; }
        });
        return closed;
    }
};

document.addEventListener('click', (e) => {
    if (e.target.closest('.popover') || e.target.closest('[data-popover-trigger]')) return;
    UI.closePopovers();
});

// Clicking the scrim (outside the sheet) closes dismissible modals.
document.addEventListener('mousedown', (e) => {
    const layer = e.target.classList && e.target.classList.contains('modal-layer') ? e.target : null;
    if (!layer || layer.hasAttribute('data-no-esc') || layer.hasAttribute('data-no-scrim-close')) return;
    const cancel = layer.querySelector('[data-cancel]');
    if (cancel) cancel.click(); else UI.closeModal(layer.id);
});
