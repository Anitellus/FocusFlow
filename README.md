# Sectioncut Tally

A calm, drafting-room workbench for doing one piece of work at a time. Sectioncut Tally is built around ADHD-friendly execution: plan in one mode, work in another, and keep exactly one cut on the dial.

It is a personal, single-user web app. Everything saves on the device instantly; sign in with Google to keep your laptop, phone and desktop on the same private workspace.

> Formerly **FocusFlow**. Existing FocusFlow data migrates automatically the first time you open this version (see [Migration](#migration-from-focusflow)).

---

## How it works

**Two modes, one wall**

* **Operator · Execute.** The Sheet GPS card shows where you are: the Headliner Sheet, its phase rail, an anchor from your last session, and a Front Rail of up to 3 pinned cuts. Below it, the Drafting Dial runs one cut at a time, with Tiny Starter Steps and an optional spec drawer.
* **Architect · Plan & Slice.** Four tabs: **Sectioncut Board** (phases, tracks and cuts with inline planning), **Flat File Vault** (1 Headliner + 1 Co-Pilot, everything else filed), **Horizons** (calm schedule with recalibration), and **Tally Ledger** (five gauges plus a per-sheet Output Log). Switching into Architect pauses the clock and logs the session.

**Vocabulary**

| Term | Meaning |
| --- | --- |
| Headliner Sheet / Co-Pilot Sheet | The two active projects. Everything else lives in the Flat File. |
| Cut | A task. ⚡ Ready Cut · 🔍 20m Spike · 🐘 Boulder |
| Optional Box | An optional time box. Open flow is the default. |
| Scratch Sheet | Park stray thoughts without leaving the cut (`Alt+S`). |
| Flat File | Safe drawer for parked sheets. |
| As-Built Archive | Finished sheets with a printable As-Built debrief. |
| Recalibrate | Move a past-due date forward from today. |
| Night Studio | Full-screen ambient focus room with procedural rain or brown noise. |

**Guardrails**

* Clicking the dial on a 🐘 Boulder opens **Slice It** instead of starting the clock. A 🔍 Spike auto-boxes 20 minutes.
* Pausing stops the clock immediately, then offers an optional anchor: *Stopped at* and *Next 60-second spark*.
* After 90 minutes of continuous focus a 3-minute pace boundary appears. A pause of 10+ minutes resets the counter.
* If the tab stays hidden for 15 minutes the clock pauses at the 15-minute mark.

**Keys:** `Space` start/pause · `Alt+S` Scratch Sheet · `Alt+1` Operator · `Alt+2` Architect · `Esc` close / leave Night Studio.

---

## Architecture

A static, client-side app (GitHub Pages friendly).

```text
index.html          Title block, Operator view, Architect shell, Night Studio, modals
css/style.css       Semantic tokens + Day Vellum, Cyanotype Blueprint, Night Studio themes
js/ui.js            Toasts, confirm/choice dialogs, popovers, Tally Stamp
js/storage.js       State schema, FocusFlow migration, JSON backup, Firebase sync
js/audio.js         Cue profiles and procedural Night Studio soundscapes
js/ledger.js        Tally Ledger gauges and Output Log
js/calendar.js      Horizons
js/blueprint.js     Markdown/JSON blueprint import, LLM prompts, Markdown export
js/treescope.js     Sectioncut Board
js/app.js           Operator engine, timer, Vault, Night Studio, routing
```

External scripts: Tailwind CDN (layout utilities only; every colour maps to a CSS token), Lucide icons, IBM Plex fonts, and the Firebase compat SDK. If Firebase cannot load, the app keeps working locally.

---

## Data, sync and backups

* **Local key:** `sectioncut_tally_v1` in `localStorage`, written on every change.
* **Cloud document:** `users/{uid}/sectioncut_tally/workspace` in Firestore, private to the signed-in account.
* **Sync rules:** each push carries a revision number. A newer copy from another device is applied automatically, but never while you are typing or in an open form (it waits until you finish). A running timer on this device is never overwritten. If this device and the cloud both changed since the last sync, you choose which copy to keep and the other is saved on the device as `sectioncut_tally_v1_before_sync`.
* **Live session:** while a clock runs, other devices show “In flow on your phone since 14:02”.
* **Backups:** *Local & Cloud → Export JSON* downloads `sectioncut-tally-backup-YYYY-MM-DD.json`. *Import JSON* accepts both Sectioncut Tally and FocusFlow (v11) backups and runs them through the same migration.
* Firestore documents are limited to 1 MB. Output Log photos are compressed to 400×400 JPEG; the Local & Cloud drawer shows your footprint.

### Migration from FocusFlow

On first load, if `sectioncut_tally_v1` does not exist but `focus_flow_master_v11` does, the legacy data is copied, normalised and saved under the new key. **The legacy key is never modified or deleted.** Themes map `light → vellum`, `dark → blueprint`, `earth`/`fire → night`; mascot and colour-picker fields are dropped; every cut gets a valid readiness and pin state; the 1 + 1 slot rule and the 3-cut Front Rail cap are enforced (overflow sheets are filed, never deleted).

When you sign in for the first time after the update and the new cloud document does not exist yet, the app reads the old `focus_flow/user_workspace` document once. If it holds data, you choose which copy becomes your workspace. The old document is never written to.

---

## Setup (your own Firebase project)

1. Fork this repository.
2. In the [Firebase Console](https://console.firebase.google.com/), create a project, add a **Web app**, and copy its `firebaseConfig` into `js/storage.js`.
3. **Authentication → Sign-in method:** enable **Google**. Under **Settings → Authorized domains**, add `<your-github-username>.github.io`.
4. **Firestore Database:** create a database in production mode, then set the rules below.
5. **GitHub Pages:** Settings → Pages → Deploy from branch `main`, folder `/ (root)`.

### Firestore Rules

Replace `your.email@gmail.com` with your lowercase Google address. The second block keeps the old FocusFlow document readable so the one-time cloud migration can find it; you can delete that block once every device has synced.

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // Sectioncut Tally: one private workspace per signed-in user
    match /users/{uid}/sectioncut_tally/{doc} {
      allow read, write: if request.auth != null
                         && request.auth.uid == uid
                         && request.auth.token.email.lower() == "your.email@gmail.com";
    }
    // Legacy FocusFlow document: read-only, for the one-time migration
    match /focus_flow/user_workspace {
      allow read: if request.auth != null
                  && request.auth.token.email.lower() == "your.email@gmail.com";
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

If the rules are not updated, the Local & Cloud drawer shows **Cloud rules need an update** and work continues to save on the device.

---

## Blueprint import

1. *Architect → Import Blueprint → Copy Stage 1* and paste it into your AI chat. Answer its questions.
2. *Copy Stage 2* to get a Markdown blueprint back:

```markdown
# Backyard Deck [2027-04-01]
Goal: A level deck ready for the first summer dinner

## Framing
### Ledger
- ⚡ Cut ledger boards (45m)
  Acceptance: flush to the rim joist
  * Find the circular saw (2m)
- 🔍 Check lag bolt spacing (20m)
- 🐘 Frame the whole deck
```

3. Paste it and choose **New root sheet(s)** or nest it inside the active sheet. New root sheets fill an empty bench slot or go to the Flat File.
