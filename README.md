# Sectioncut Tally

A calm workbench for doing one task at a time. Pick a task, press Start, press Done, and the next one is ready.

It is a personal, single-user web app. Everything saves on the device instantly; sign in with Google to keep your laptop, phone and desktop on the same private workspace.

> Formerly **FocusFlow**. Existing FocusFlow data migrates automatically the first time you open this version (see [Migration](#migration-from-focusflow)).

---

## How it works

* **Operator** is where you work: one task, one stopwatch (the Drafting Dial), Start and Done. Next up, micro-steps, notes and project progress are in a closed **Details** drawer. "Where I left off" appears only when you left yourself a note.
* **Architect** is where you plan, in three tabs:
  * **Plan** shows one project and one phase at a time, with Horizons (the calendar) beside it. The **More** menu holds the whole project tree, project settings, parking and finishing a project, and importing a plan.
  * **Parked & Finished** holds projects you set aside or completed.
  * **Progress** shows your weekly rhythm, time and finished tasks. History and results are under More detail.

A three-screen welcome opens on the first visit, and again from the **?** button.

**Good to know**

* Two projects can be active at once. Others wait in Parked.
* A task marked 🐘 is too big to start, so the app asks you to split it first. A 🔍 task gets a 20-minute limit.
* The stopwatch keeps running while you use another tab. After 90 minutes in a row it pauses for a 3-minute break. If the device was asleep, only the time up to that break is counted.
* If the page is closed while the stopwatch runs, up to 15 minutes after closing are counted.
* After a session of a minute or more, Pause offers to save where you left off.

**Keys:** `Space` start/pause · `Alt+S` Scratch Sheet · `Alt+1` Operator · `Alt+2` Architect · `Esc` close.

**Renaming things:** most names shown in the app are in `js/labels.js`.

---

## Architecture

A static, client-side app (GitHub Pages friendly).

```text
index.html          Header, Operator, Architect, Focus Room, dialogs
css/style.css       Colour tokens and the three themes
js/labels.js        Names shown in the app, in one place
js/ui.js            Notices, confirm/choice dialogs, popovers, the Done stamp
js/storage.js       Saved data, FocusFlow migration, backups, Firebase sync
js/audio.js         Start, pause and done sounds
js/ledger.js        Progress
js/calendar.js      Calendar
js/blueprint.js     Import a plan from an AI chat, export as Markdown
js/treescope.js     Whole project tree
js/plan.js          Plan: one phase at a time, and the More menu
js/app.js           Operator, stopwatch, welcome, projects, screen routing
```

External scripts: Tailwind CDN (layout utilities only; every colour maps to a CSS token), Lucide icons, IBM Plex fonts, and the Firebase compat SDK. If Firebase cannot load, the app keeps working locally.

---

## Data, sync and backups

* **Local key:** `sectioncut_tally_v1` in `localStorage`, written on every change.
* **Cloud document:** `users/{uid}/sectioncut_tally/workspace` in Firestore, private to the signed-in account.
* **Sync rules:** each push carries a revision number. A newer copy from another device is applied automatically, but never while you are typing or in an open form (it waits until you finish). A running timer on this device is never overwritten. If this device and the cloud both changed since the last sync, you choose which copy to keep and the other is saved on the device as `sectioncut_tally_v1_before_sync`.
* **Live session:** while a clock runs, other devices show “In flow on your phone since 14:02”.
* **Backups:** *Save & sync → Save a backup* downloads `sectioncut-tally-backup-YYYY-MM-DD.json`. *Restore a backup* accepts both Sectioncut Tally and FocusFlow (v11) backups and runs them through the same migration.
* Firestore documents are limited to 1 MB. Progress photos are compressed to 400×400 JPEG; the Save & sync drawer shows your footprint.

### Migration from FocusFlow

On first load, if `sectioncut_tally_v1` does not exist but `focus_flow_master_v11` does, the legacy data is copied, normalised and saved under the new key. **The legacy key is never modified or deleted.** Themes map `light → vellum`, `dark → blueprint`, `earth`/`fire → night`; mascot and colour-picker fields are dropped; every task gets a valid readiness and pin state; the limits of 2 active projects and 3 starred tasks are enforced (extra projects are parked, never deleted).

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

If the rules are not updated, the Save & sync drawer shows **Sync needs setup** and work continues to save on the device.

---

## Importing a plan

1. *Architect → Plan → More → Import a plan → Step 1: copy planning questions* and paste it into your AI chat. Answer its questions.
2. *Step 2: copy format request* to get the plan back as Markdown:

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

3. Paste it and choose **A new project** or place it inside the current one. New projects become active if there is room, or wait in Parked.
