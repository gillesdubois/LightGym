<p align="center">
  <img src="public/icon.svg" width="88" alt="LightGym logo: an open stopwatch ring around an L">
</p>

<h1 align="center">LightGym</h1>

<p align="center">A training log that reads your notes the way you write them.</p>

<p align="center"><a href="https://lightgym.vercel.app/"><b>Open the app → lightgym.vercel.app</b></a></p>

> [!NOTE]
> This is a personal project, vibe-coded for my own use. It brings together, in a simpler form, a few apps I like: Calistree for training, Seconds Pro for interval timers, and plain-text notes for logging. The app is public and free to use, but I make no promise that it works, that it is complete, or that it will keep evolving.

---

Most workout apps make you pick every exercise from a built-in library. If your movement isn't there (a front lever variation, a home-made superset, an unplanned climbing session), you either fake it or give up. At the other end, a phone note accepts anything but does nothing for you during the session (rest, timers) or after it (progress, history).

LightGym sits in between. You write the way you would in a notebook:

```
Pull-ups +12kg 4x [5-6] : 6,5,4,4
```

The app reads the exercise name, load, number of sets, target range and your results, and highlights the sets that reach the top of the range. It never rejects a line: anything it doesn't understand is kept as a note.

<p align="center">
  <img src="docs/screenshots/today.png" width="220" alt="Today view: blocks planned today and coming up">
  <img src="docs/screenshots/session.png" width="220" alt="Session in progress: the current superset in focus, logged sets and rest timer">
  <img src="docs/screenshots/timer.png" width="220" alt="Jump rope interval timer, 60 s work / 20 s rest">
</p>
<p align="center">
  <img src="docs/screenshots/calendar.png" width="220" alt="Calendar with done sessions, activities and planned blocks">
  <img src="docs/screenshots/exercise.png" width="220" alt="Exercise history with its progress curve">
  <img src="docs/screenshots/import.png" width="220" alt="Notes import: preview of the recognised days">
</p>

## What it does

**Planning**
- Your program is written as plain text. Each heading becomes a block: a strength session, yoga, a run.
- You place blocks on the calendar, move them when your week shifts, repeat one over the week, or plan your typical week in one tap.
- The Today screen shows what is planned today, what you've done and what comes next. Opening a block shows its content without starting anything.

**During a session**
- One block at a time: the current exercise stays in focus and the app moves to the next block once its sets are logged.
- Logging a set starts the rest timer, with 3-2-1 beeps and a vibration at the end.
- For timed sets such as `Plank 3x [30s]` or `Front lever 5x [8-12s]`, a countdown starts after a three-second preparation. Adjust the duration, pause or resume, then use the measured time and confirm the set. A stopwatch is also available. Each timed exercise in a superset has its own control.
- The active block shows the previous performance, including its load, target and date.
- Adapt the load, variation, targets, sets or rest during a session. Logged sets keep their original parameters; remaining sets become a new block. Updating a selected program block is a separate, explicit action. Earlier sets can be corrected directly.
- Timed blocks (yoga, a mobility routine) run step by step on their own, with cues, side switches and the time actually spent logged at the end.
- "Bonus" blocks can be skipped with one tap when time runs short.
- The screen stays awake while you train, so you don't unlock your phone between sets.

**Around your sessions**
- Interval timers: jump rope 60/20, tabata, HIIT, EMOM, custom settings, plus a stopwatch.
- Outside activities (cycling, running, hiking, climbing, yoga…) take two taps to add, with duration, distance and pace.

**Afterwards**
- The calendar shows done sessions, activities and distances alongside what is planned.
- Each exercise has its own history and curve; supersets are split into their two exercises. Filter by load, unit and side, and choose best set or session total. Minutes and clock notation are converted to seconds for comparisons; graph spacing follows the dates.
- Link exercise aliases to combine their history, or remove a link to separate it again. Variations in parentheses stay distinct by default.
- A weekly review compares completed sessions, exercise sets and logged duration with the previous week, alongside remaining planned blocks. An optional Easy / Normal / Hard rating adds context to a session.
- Bulk import takes weeks of notes pasted as they are, with a preview before anything is saved.
- A week exports to Markdown (Obsidian-friendly), or to a review prompt ready to paste into an AI assistant, with your context, program and progress.

## Your data stays with you

LightGym saves your training log in your device's browser. Connecting Notion is optional and can send copies of completed workouts and your saved program to the database you pair. You can export and restore a JSON backup from Tools → Backup, which is also how you move between devices. The app records the last export request and shows a reminder after at least five saved sessions when no export is recorded or the last one is at least seven days old. Check that the downloaded file is safely stored.

Backups are validated before restoration. Before replacement, erasure or an import that replaces sessions, the app keeps one local recovery copy, available in Tools → Backup. This copy protects against mistakes; an external JSON file is still needed if the browser clears its storage.

Program drafts, import text and unfinished session inputs survive navigation and reloading. Rest, interval, guided-block and set timers retain their timestamps on this device. An elapsed countdown waits for you to use and confirm its result; it never logs a set automatically. Browser suspension or a closed app can prevent sounds from playing at the scheduled time; elapsed time catches up when the app returns.

On iPhone or iPad, open the app in Safari, then Share → Add to Home Screen. It then opens full screen and works offline, and Safari no longer clears its data after 7 days without a visit.

## Optional Notion connection

LightGym saves each workout locally first. Pair one logging device with a private Notion database to send completed workouts and later corrections. Each page contains the workout date, title, recorded exercises, activities and session notes, plus measured duration and effort when available. Program sync is a separate option. Drafts and personal coaching context stay on your device.

### Connect from the app

1. Create a private, full-page Notion database with a single data source for your training log.
2. In Notion, create an internal connection with **Read content**, **Insert content** and **Update content**. Add the connection to the training database and copy its token. [Notion authorization guide](https://developers.notion.com/guides/authorization/overview)
3. In **Tools → Sync → Notion**, enter the database link or ID and the internal connection token. Select **Connect this device**. LightGym checks the database and adds a **LightGym ID** text column if needed. If you previously paired through Vercel, connect to the same database to resume pending work.
4. New completed workouts sync automatically. **Send existing history** includes workouts that were already complete at pairing.
5. Choose **Send only** (default) or **Two-way** under **Program sync mode**, then enable **Current program**. If the program is already enabled, just change the mode. Existing connections keep their previous behavior. Both modes use the same page, with the stable **LightGym ID** `lightgym:current-program`. The full saved text, including comments, is shared.
6. In ChatGPT, authorize the Notion app separately. For example, ask it to compare **LightGym — Current program** (or **LightGym — Programme actuel** in French) with your recent workouts. Availability depends on your ChatGPT account and workspace. [ChatGPT Notion setup](https://help.openai.com/en/articles/12532955-notion-app-and-setup-in-chatgpt)

The browser calls the Notion API directly. The token stays in this browser’s local storage between visits and is excluded from workout exports and recovery copies. Scripts running on the LightGym origin can read it. Use a trusted device and grant the connection access only to the training database. Disconnecting removes the token from this browser, including offline. Revoke the connection in Notion to invalidate its token across devices. [Notion browser API guidance](https://github.com/makenotion/notion-sdk-js#browser-usage)

### Daily use

The Sync tab shows the destination, status for workouts and program, and last successful send. **Sync now** checks for pending changes and retries errors. You can pause either category independently. Resuming sends outstanding changes. Clearing the local program or disabling program sync leaves the last Notion copy in place. Offline changes resume when LightGym is open and online again. Sync uses HTTPS and a browser with Web Locks support, including recent Safari. Use one device as the writer for each training log. The export language is the interface language at pairing.

Workout results always go from LightGym to Notion. Edit them in LightGym. Deleting a session in its editor moves its linked page to Notion's trash. After a restore, bulk import or local reset, the Notion menu lists removed workouts for review before archiving their pages. **Disconnect** stops sending on that device and clears its sync progress. Existing Notion pages and local workouts are preserved. Sending history after reconnecting matches existing pages by LightGym ID.

### Editing the program in Notion

**Send only** publishes local saves. A save can overwrite changes made directly on the Notion page.

**Two-way** checks the program when LightGym starts, returns to the foreground or reconnects, and before sending a program change. **Sync now** also checks for changes. LightGym compares each copy with the last common version. An edit on just one side propagates automatically. A draft blocks incoming changes until saved or discarded. Workouts already started, calendar entries, results and settings keep their own data.

Use the same [program syntax](#writing-your-program) on the linked Notion page, including level-two headings for workouts, bullets for exercises and quotes for cues. Keep the LightGym ID intact. Only the program body is imported. The modification header is ignored. Extra page content, unsupported blocks and incomplete or empty pages can prevent import.

If both copies changed differently or a first connection finds two different programs, **Tools → Sync** shows the two versions with differing lines highlighted. You can decide later, keep LightGym or use Notion. LightGym rechecks the versions before applying your choice. Deleting a previously synced page requires an explicit action to recreate it. Clearing the local program does not erase the Notion page.

**Program history** in **Tools → Program** and **Tools → Sync** keeps up to ten previous versions locally and in JSON backups. Restoring one counts as a new local edit and follows the selected sync mode. The displaced version is kept in history. Save or discard an open draft before restoring.

## English or French

The interface is available in English and French. It follows your device language by default; you can change it in Tools → Settings. Notes and programs are read in both languages whatever the setting, so `Mon 05/10` and `Lun 05/10`, `Other:` and `Autre :`, `rest 1:30` and `repos 1:30` all work. Markdown exports and review prompts use the interface language.

## Writing your notes

There is no strict syntax, just a few markers:

```
# Week of 05/10

## Mon 05/10 — Upper body
* Pull-ups +12kg 4x [5-6] : 6,5,4,4
* Front lever one-leg 5x [8-12s] : L 12s, R 12s, L 11s, R 11s
* Pistol / Goblet squat 20kg 4x [5-6 / 8-10] : 6/10, 6/10, 5/10
Other:
- Bike 7 km
Note: a bit tired.

## Tue 06/10 — Cardio
- Running 3 km in 19 min
```

| Marker | Meaning |
|---|---|
| `4x` | number of sets |
| `[5-6]`, `[8-12s]` | target (reps or seconds) |
| `+12kg`, `20kg` | load |
| `6,5,4,4` | result of each set |
| `L 12s`, `R 11s` | left or right side (`G`/`D` in French) |
| `6/10` | superset: exercise 1 / exercise 2 |
| `Other:` | outside activities (cycling, running, hiking, climbing…) |
| `Note:` | free text |

Dates are written day first (`05/10` is 5 October). When the year is missing, the importer picks the one that keeps the date out of the future. A day can also start with `Mon 05/10:` or `Monday 14` when the week is given, and the older `4x Pull-ups 12kg : Target 4-6` followed by `- 6,5,5,4` is understood too. The app's Markdown export can be imported back as is.

## Writing your program

```
## Monday — Pull
Block 1 · skill | rest 2:30
- Front lever one-leg 5x [8-12s]
Superset A · core | 4 rounds | rest 1:30
- Strict pull-ups [8-10]
- Kettlebell swing 20 kg [15]
Superset B · bonus | 3 rounds | rest 1:30
- Ring rows [10-12]
- Gorilla row KB [8-10 / arm]

## Tuesday — Cardio
- Running : 3-4 km easy
```

A line with a duration is a timed step. Consecutive timed lines form a guided block: the app runs each step on a timer, switches sides with a beep and shows your cue (a `>` line right below):

```
## Mobility routine
- Wrists : 1:00
> On all fours, rock forward and back.
- Ankles, knee to wall : 0:45 / side
> Foot 10 cm from the wall, heel down.

## Yoga
- Yoga : 15 min
```

Each heading is a block you can plan on any day. A heading that starts with a weekday is part of your typical week, which "Plan the typical week" places in one tap; you can still move those blocks afterwards. `core` marks a block you always do, `bonus` one you can skip, `skill` a technique block that gets the longer rest. An example program loads on first launch.

## Running the project

Requires Node.js 20 or later.

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # parsers, backups, progress, timers and initial view rendering
npm run build    # type check and production build into dist/
```

Stack: Vite, React and TypeScript, with vite-plugin-pwa for installation and offline use. The optional Notion connection runs in the browser. Parsing logic lives in `src/lib`, screens in `src/views`.

## Deploying

The training app can be hosted as a static site. On [Vercel](https://vercel.com), import the repository: the Vite preset is detected, with `npm run build` as the build command and `dist` as the output folder. The same static build supports the Notion integration on any HTTPS host. Connection details are configured per device in the app.

## Current limits

- Dates are always day first (`05/10` is 5 October), including in English.
- There is no automatic sync between devices; the JSON backup is the way to move data.
- Unlabelled per-side pairs such as `4/4` use first value = left, second value = right in the history filters. Explicit `L`/`R` or `G`/`D` labels avoid ambiguity.
- Session duration is available for sessions started and finished in the app; older imports have no measured session duration.
- Timer alerts depend on browser audio and background execution permissions.
