# Say It! Communication Challenge — v2.1.0

A real-time, Taboo-style communication game for one-to-one mentoring with support engineers. The static site runs on Netlify; Supabase provides email/password mentor authentication, protected session state and live updates.

## What changed in v2.1.0

- Engineers now land on a waiting screen instead of seeing the first card immediately.
- The waiting screen greets the engineer by name.
- The mentor console has a visible engineer-link field and a dedicated **Start session** button.
- A green **Mentee · Connected** badge beside the launch controls uses Supabase Realtime Presence. It updates when a mentee joins or leaves; abrupt disconnects may take a short timeout to register. If the mentor loses Realtime, the badge reports that connection status is unavailable.
- The first card is sent only when the mentor selects **Start session**.
- The library now contains 350 cards: 200 from the supplied Taboo PDF, 50 Esko products, 50 technical terms, and 50 customer challenges.
- Every target and forbidden entry is limited to one or two words.
- Custom cards and CSV imports now follow the same one-or-two-word rule.
- The engineer waiting screen explains the rules; live cards use a vertical Taboo-card layout with forbidden words stacked beneath the target and a flip animation. Card entries can wrap between words, while long individual words resize to fit on phones.
- Mentors can reveal a clue and show or hide the timer on the engineer’s screen; the timer starts hidden there.
- Each built-in card has a short, tailored clue, separate from the mentor’s model explanation.
- The timer appears beside the theme, without revealing the difficulty. Mentors can enter a duration or use 30-, 20-, and 10-second shortcuts.
- Running timers pulse during the last five seconds and signal when time is up; reduced-motion preferences are respected.
- Engineers can select **Guessed** or **Taboo** to score the current card and move on while the mentor console is open.
- The live mentor console uses a tighter layout to reduce scrolling.
- After ending a session, **New session** returns to setup without signing out. Any unsaved mentor notes are saved before leaving the ended session; creating the next session generates a fresh link and keeps the previous session's data.

## What changed in v2.0

- The mentor’s target and forbidden words are **hidden by default** on every new card. **View forbidden words** shows only those words; **View words** reveals the full card when needed.
- The mentor console now requires a **Supabase Auth email/password account**.
- Change among **Everyday English, Technical Talk, Customer Challenge and Mixed Challenge** during a live session.
- Change **Beginner, Intermediate or Advanced** during a live session. The same engineer link continues to work.
- Beginner now shows **4 forbidden words**; Intermediate shows 5; Advanced shows 6.
- The included SQL works as both a fresh install and a safe upgrade from v1.

The package also retains custom cards and CSV import/export, live timer and score controls, observations, mentor notes, CSV session summaries, Realtime notifications and polling fallback.

## Welcome and activity introductions

The mentee first sees a personalized, activity-neutral welcome: **Your mentor will start an activity when ready.** No Taboo rules or activity picker appear on that screen.

When the mentor starts Taboo or selects Reading aloud, the mentee sees a short introduction for that activity with a **Continue** button. Introductions contain no timer, scores, cards or passages. Continue reveals the latest activity view, not a snapshot from when the introduction opened. If the mentor has not shown a passage/card yet, the usual hidden/waiting view appears.

Each introduction is dismissed once per activity per session, remembered across reloads in the same browser tab. New cards/passages and returning to an acknowledged activity do not repeat it; another session link has separate flags. If browser storage is blocked, a warning is logged/displayed and dismissal lasts only for the current page.

Activity switching stops the Taboo timer. Continue never starts it or signals readiness to the mentor; explicit mentor timer controls remain unchanged. Session Pause always blanks introductions too, and ending a session takes precedence. These are local presentation changes and require no additional database migration beyond the existing app migrations.

## Reading aloud

The live console's **Activity** selector switches between Taboo and Reading aloud on the same mentee link. Switching stops the Taboo timer and preserves its card and scores; normally returning to Taboo leaves the timer stopped until you start it again. A pending mentee result is settled once before switching. The separate session-wide Pause/Resume control below preserves the timer's pre-pause running intent.

1. Select **Reading aloud**, then choose one of the 10 supplied pronunciation-workbook passages, from beginner to advanced, or paste your own title and text.
2. Select **Use this passage**. The mentor can always read the selected passage. Workbook pronunciation focus and challenge words appear only in the mentor view.
3. Select **Show passage** to publish it. Entering Reading or replacing a passage starts hidden. Editing the input fields does not change the selected live text.
4. Select a sentence in the mentor preview to highlight it on both screens; **Clear highlight** removes the selection. **Center on mentee screen**, above the selected passage, scrolls the highlighted sentence into the center of the mentee's view (within page scroll limits), even if it is already visible. Highlighting alone never requests scrolling. The button requires a shown passage, a highlight and an unpaused session; repeated presses work independently. Scrolling is smooth unless reduced motion is enabled. Requests expire after 10 seconds and are not replayed on joining/reconnecting.
5. Optionally send **Slow down**, **Pause at punctuation**, or **Good pace**. A gentle cue appears briefly in a sticky strip that stays visible while the mentee scrolls through the passage, without jumping their reading position or making sound. Old cues are not replayed on joining/reconnecting.
6. Save private clarity, pronunciation and pacing assessments and passage notes. Feedback is also saved before replacing a passage, switching activities, ending the session or creating a new one; a failed save prevents leaving. CSV summaries include saved per-passage feedback separately from Taboo scores. Draft feedback must be saved before exporting.

Feedback is optional: **Needs practice** means frequent support is needed; **Developing** means occasional support; **Clear and consistent** means understandable throughout. **Not assessed** is not a low score. Coach intelligibility, not removal of regional accents.

If another mentor tab changes the selected passage while you have unsaved feedback, your fields are preserved instead of being assigned to the wrong passage. Copy that feedback before using **Load current passage feedback**; discarding it requires confirmation.

Custom titles support 1-160 characters, passages 1-20000 characters (up to 2000 sentences), and reading notes up to 5000 characters. Custom passages are stored with the current session, not in a reusable library; ending the session does not automatically delete them. Unused editor drafts remain in the current page until selected and are lost on reload; a browser warning protects unsaved work where supported.

Only the selected, shown passage is returned in public session state. Private feedback, workbook guidance and hidden passages are omitted. Hiding text cannot revoke a passage a mentee has already seen. Built-in workbook assets are distributed with the static site and are inspectable, so mentor-only guidance is not confidential storage. Do not paste customer secrets or other confidential material.

There is no reading timer, recording, microphone access, automatic speech grading, retell mode or comprehension quiz.

## Show or hide content for the mentee

- **Taboo:** use **Hide Taboo card / Show Taboo card** in the **Mentee view** row. This does not change the mentor's own View words / View forbidden words preview controls.
- **Reading:** use **Show passage / Hide passage** beside the reading heading. The mentor's selected passage remains visible.
- Both controls show a **Visible to mentee / Hidden from mentee** status. Hiding a Taboo card also hides its hint and disables mentee result buttons; the timer keeps its existing behavior. Every new Taboo card is automatically shown.
- Hidden card content is omitted from public session state. Hiding cannot revoke something already seen, and the bundled built-in library is still a public static asset.

## Pause for conversation or private preparation

- **Pause session** gently fades the entire mentee activity area to a blank background. Only the logo and service-connection badge remain; there is no pause message, card, passage, timer, score or active result button.
- The mentor can privately change activities, prepare another card/passage, adjust the stopped timer, highlight sentences and save notes/feedback. Scoring and live coaching cues are unavailable while paused. Existing Show/Hide controls remain separate; they cannot reveal activity during a session pause.
- **Resume session** reveals the currently selected card or passage, even if its Show/Hide flag was hidden. Select a passage or prepare the first card before resuming.
- A Taboo timer restarts only if it was running before Pause. The same card retains its remaining time; preparing a new card resets to its configured duration. Reading never starts a timer. An accepted pre-pause mentee result is processed once; new results are rejected while paused.
- Paused public state omits activity content, timers, scores and pending outcomes. Previously viewed content cannot be revoked. Fade-out lasts `180ms`; initial paused loads and reduced-motion preferences hide immediately.
- Both screens report their own service connection: **Connected**, **Connected · polling fallback**, **Reconnecting** or **Offline**. Successful requests can keep the session working when Realtime is unavailable. The mentor's separate **Mentee · Connected** presence badge is unchanged.
- Connection loss disables mentee results until state is refreshed. An offline mentee cannot receive a new remote pause or resume until connectivity returns; an already paused screen stays blank during reconnection.

## Project files

- `index.html` — landing and engineer-link join page
- `admin.html` — authenticated mentor console
- `engineer.html` — login-free engineer screen
- `assets/` — styles, scripts and 350-card library
- `UI-DESIGN.md` — current colors, typography, screen layouts and animations
- `card-library-v2.1.0.csv` — complete, auditable card list
- `cards.v2.1.0.json` — structured card data
- `netlify/functions/config.mjs` — exposes only the browser-safe Supabase URL and publishable key
- `supabase/schema.sql` — fresh install or in-place v2 upgrade
- `supabase/upgrade-v2.sql` — duplicate convenience copy for an existing v1 project
- `supabase/upgrade-live-controls.sql` — targeted RPC update for existing v2.1 projects
- `supabase/upgrade-mentee-controls.sql` — adds engineer scoring and includes the live clue/timer public-state update
- `supabase/upgrade-reading.sql` — adds reading state, activity switching and protected reading RPCs
- `supabase/upgrade-session-pause.sql` — adds session-wide Pause/Resume, private preparation and stale-timer protection
- `supabase/upgrade-reading-focus.sql` — adds mentor-requested highlighted-sentence centering; apply last
- `assets/reading-passages.js` — the 10 supplied workbook passages and mentor guidance
- `assets/reading.js` — sentence rendering and coaching cue helpers shared by both screens
- `tests/` — local validation tests

## Update an existing v2.1 project

In Supabase SQL Editor, run the complete `supabase/upgrade-mentee-controls.sql`. It preserves existing sessions, enables the tailored clues and timer update, and removes the difficulty label from public session state; you do not need to run `upgrade-live-controls.sql` separately. Run it again if you applied an earlier version. Then deploy the updated files and hard-refresh both game screens. Do **not** rerun the full `schema.sql` on an existing installation, and do not run `upgrade-live-controls.sql` after the mentee-controls migration, because it replaces the public-state function.

**Run `supabase/upgrade-reading.sql` after the mentee-controls migration, then `supabase/upgrade-session-pause.sql`, then `supabase/upgrade-reading-focus.sql`, before deploying the updated website.** They preserve existing rows and default existing sessions to unpaused Taboo. Each is safe to rerun individually. Do not run older migrations afterward: they replace guarded RPCs and public-state filtering.

If you already applied an earlier reading migration, rerun its updated version first to enable the Taboo show/hide RPC, then apply `supabase/upgrade-session-pause.sql` and `supabase/upgrade-reading-focus.sql`. If the current pause migration is already installed, only `supabase/upgrade-reading-focus.sql` is needed. Deploy the updated website and refresh both screens together.

For a fresh install, run `supabase/schema.sql`, then `supabase/upgrade-mentee-controls.sql`, then `supabase/upgrade-reading.sql`, then `supabase/upgrade-session-pause.sql`, then `supabase/upgrade-reading-focus.sql`. When upgrading from v1, use `supabase/upgrade-v2.sql` instead of `supabase/schema.sql`, followed by those same four migrations in order.

## A. Upgrade an older v1 Say It! site

Do these steps in order so the new authenticated code and database functions switch together.

1. **Back up if desired.** In Supabase, use Table Editor to export `game_sessions`. The upgrade does not drop that table or delete rows.
2. Open **Supabase → SQL Editor → New query**.
3. Run the entire contents of `supabase/upgrade-v2.sql`, then `supabase/upgrade-mentee-controls.sql`, then `supabase/upgrade-reading.sql`, then `supabase/upgrade-session-pause.sql`, then `supabase/upgrade-reading-focus.sql`. A successful run normally ends with “Success. No rows returned.”
4. Open **Supabase → Authentication → Users → Add user**.
5. Enter the mentor email and a strong password. Select **Auto Confirm User** (wording can vary) so the account can sign in immediately.
6. For a single-mentor site, disable public registration under **Authentication → Providers → Email** by turning off **Allow new users to sign up**. The game has no sign-up screen, but disabling registration is the stronger setting.
7. Replace the contents of your GitHub repository with this package while keeping the same repository and Netlify site.
8. Commit once. Netlify deploys the full update.
9. Your existing Netlify variables remain valid: `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`.
10. Test `/admin.html` in an incognito window: sign in, create a session, copy the engineer link and open it in a second incognito window. Confirm the waiting screen appears before you select **Start session**.

Existing v1 sessions have no mentor owner. They remain in the table for history, but cannot be resumed in the v2 mentor console. Create a new authenticated session after upgrading.

## B. Fresh deployment

### 1. Create and configure Supabase

1. Create a project at Supabase.
2. In **SQL Editor**, run all of `supabase/schema.sql`, then `supabase/upgrade-mentee-controls.sql`, then `supabase/upgrade-reading.sql`, then `supabase/upgrade-session-pause.sql`, then `supabase/upgrade-reading-focus.sql`.
3. In **Authentication → Users**, add the mentor’s email/password account and auto-confirm it.
4. Under **Authentication → Providers → Email**, disable **Allow new users to sign up** when only invited mentors should have access.
5. In **Project Settings → Data API**, copy the Project URL. It must look like `https://xxxx.supabase.co` with nothing after `.co`.
6. In **Project Settings → API Keys**, copy the **publishable** key (`sb_publishable_...`). Never use a secret/service-role key in Netlify or browser code.

### 2. Deploy through Git and Netlify

This project includes a Netlify Function, so use a Git-connected Netlify site (recommended) or Netlify CLI—not the simple static drag-and-drop uploader.

1. Create a GitHub repository and upload the **contents** of this folder. `index.html` and `netlify.toml` must be at the repository root.
2. In Netlify, choose **Add new site → Import an existing project** and select the repository.
3. Netlify reads `netlify.toml`; no build command is required.
4. Under **Site configuration → Environment variables**, add:
   - `SUPABASE_URL` = the exact project URL
   - `SUPABASE_PUBLISHABLE_KEY` = the full publishable key
5. Leave “Contains secret values” unchecked for these browser-safe values.
6. Make the variables available to Functions/Runtime and Production, or use the default all-scopes setting.
7. Trigger one production deploy.

### 3. Test end to end

1. Open `https://your-site.netlify.app/admin.html` in an incognito window.
2. Sign in with the mentor account.
3. Create a session and copy the engineer link.
4. Open the engineer link in another incognito window or on a phone.
5. Confirm the engineer sees a personalised waiting screen and no card.
6. Select **Start session** in the mentor console and confirm the mentee sees the Taboo introduction. Select **Continue** to reveal the first card. Reload and confirm the introduction does not repeat for this session in the same tab.
7. Confirm the mentor console says **Words are hidden**, then check that **View forbidden words** shows no target or model explanation. Try **View words** and **Hide words**.
8. Change the live theme and difficulty, then click **Apply & show next card**. The engineer view should update without a new link.
9. Test timer, Correct/Skip/Taboo, notes and CSV export.
10. Confirm the mentor can show/hide a clue and the engineer timer; draw another card and confirm the clue resets while timer visibility persists.
11. With the mentor console open, select **Guessed** and then **Taboo** on the engineer screen. Confirm each result updates the corresponding mentor score and advances the card.
12. Confirm the timer starts hidden and the difficulty is not shown to the engineer. Select **30s**, then **20s** while it is running; the timer should appear and gain 20 seconds. Test a custom duration, and hide and show the timer again.
13. Switch to Reading aloud on the same link and confirm the timer stops. The mentee sees the Reading introduction once, without a timer. Select **Continue**, then select a workbook passage and confirm it is hidden from the mentee until **Show passage**. Highlight a sentence, send a cue, hide the passage, and try a pasted passage.
14. Save reading feedback, return to Taboo and check its preserved card/score and paused timer. Export CSV and confirm private reading feedback is included only in the mentor's export.
15. Start a timer, pause the session, and confirm the mentee activity area is blank while its header remains. Prepare another card or reading passage privately, then resume. Verify only a previously running Taboo timer restarts, Reading stays untimed, and offline/reconnection badges are not overwritten by activity updates.

The mentor console must remain open and connected to process engineer results and choose the next card, including custom cards stored in that browser. Until it does, the engineer screen displays a waiting message and disables both result buttons.

Timer shortcuts and **Use time** start a countdown and show it to the engineer. If the countdown is already running, they add that many seconds instead. Reset and the next card use the most recent duration selected while stopped; added time applies only to the current countdown. When either player advances to a new card, a visible timer automatically resets and starts; a hidden or untimed timer resets and remains stopped.
The engineer timer updates locally between session refreshes and resynchronizes with the mentor’s countdown. If the connection fails, it displays the last received time while reconnecting.

## How live theme and difficulty changes work

The dropdowns in the running mentor console do not affect the current engineer card until **Apply & show next card** is clicked. That action updates the session and draws a card from the selected theme with the selected number of forbidden words:

- Beginner: 4
- Intermediate: 5
- Advanced: 6

The words are hidden again automatically whenever a new card is drawn.

## Custom-card CSV

Use these columns:

```csv
target,theme,forbidden_words,explanation,hint
Cache,technical,"memory;temporary;browser;fast;store;clear","Explain temporary saved information in plain language.","Think about keeping something handy for later."
```

Allowed themes are `everyday`, `technical`, and `customer`. Separate 4–6 forbidden entries with semicolons. The target and each forbidden entry must be one or two words. The `hint` column is optional; when absent, the model explanation is used as the clue, including for previously saved custom cards. Write a short hint without the target or forbidden words. Custom cards are stored in that mentor browser’s local storage; export them before clearing browser data or moving devices.

## Security design

- Mentor actions require a valid Supabase Auth session.
- Sessions are owned by the authenticated mentor’s user ID.
- A separate 256-bit per-session control token is generated in the browser; only its SHA-256 hash is stored in Supabase.
- Row Level Security is enabled and clients receive no direct table privileges.
- Anyone with an engineer link can read public session state and submit one Guessed or Taboo result for the current active card. The public state omits the difficulty label, mentor identity, control-token hash, hidden clues, observations and private notes. The number of forbidden words can still reveal the difficulty. A hint (or the model explanation when no hint is provided) is included only after the mentor selects **Show clue**.
- Realtime broadcasts contain only a session ID and act as a refresh signal; polling is the fallback.
- The publishable key is intentionally public. Never add the secret/service-role key.

## Local checks

With Node.js 18 or newer:

```bash
npm test
npm run check
```

No `npm install` is needed because the test suite uses only Node’s standard library. The deployed pages load Supabase JS from jsDelivr.

## Troubleshooting

- **“Supabase is not configured”** — check exact Netlify variable names and redeploy. Open `/.netlify/functions/config`; `supabaseUrl` must end at `.supabase.co`.
- **“Could not find the function…”** — run the full SQL file in the same Supabase project referenced by Netlify, then run `notify pgrst, 'reload schema';`.
- **“Invalid login credentials”** — confirm the mentor user exists, is confirmed, and the email/password are exact.
- **Engineer page does not update immediately** — it polls every three seconds even if Realtime is unavailable. Check the engineer link and Supabase status.
- **Engineer remains on the waiting screen** — select **Start session** in the mentor console. Creating a session intentionally does not send a card.
- **Engineer result remains pending** — reopen the mentor console in the browser that created the session, keep it connected, and check its connection status.
- **The card or rules look out of date, or buttons do nothing** — hard-refresh both screens after deploying. The site revalidates its scripts and styles so browsers pick up later updates.
- **Old session cannot be resumed after upgrade** — v1 rows have no authenticated mentor owner; create a new v2 session.
