# Say It! UI design reference

This document describes the current local UI implementation. The stylesheet and scripts remain the source of truth.

## Design and visual language

Say It! uses dark forest greens, a bright lime accent and warm off-white surfaces. Rounded panels, generous spacing and bold headings create a friendly coaching experience. The mentor console is light and information-dense; the mentee screen is dark with a prominent light game card.

### Color tokens

| CSS token | Value | Typical use |
| --- | --- | --- |
| `--ink` | `#102d26` | Primary text |
| `--green-950` | `#073f32` | Mentee background, dark cards, text |
| `--green-900` | `#0b523f` | Primary buttons, landing hero |
| `--green-800` | `#12644e` | Eyebrows and accent details |
| `--green-100` | `#dcece4` | Light green decorative backgrounds |
| `--lime` | `#d7f743` | Brand mark, accent buttons, timer |
| `--lime-dark` | `#bedc27` | Accent hover and hint border |
| `--cream` | `#f3f3e8` | Page background |
| `--paper` | `#fffefa` | Panels and mentee card |
| `--muted` | `#63716c` | Secondary text |
| `--line` | `#d9dfd9` | Panel borders and dividers |
| `--red` | `#b93b38` | Taboo and destructive actions |
| `--red-soft` | `#f7e4e1` | Soft red token |
| `--success` | `#13775b` | Correct actions and status |

Other component colors include the mentor background `#f1f3ed`, forbidden-word text `#872e2b`, and hint background `#f0f3e7`. Timer warnings use `#b02d2d` on the mentor screen and `#ffe3dc` text with a `#ff9580` border on the mentee screen.

### Typography

- **DM Sans**: body text, buttons and form controls; weights 400, 500, 600 and 700. Fallback: system UI, then sans-serif.
- **Manrope**: headings, brand, labels, score and mentor timer; weights 500, 600, 700 and 800. Fallback: sans-serif.
- Fonts are loaded from Google Fonts in the stylesheet.
- The mentee timer uses `ui-monospace`, Consolas or monospace, tabular numerals and a minimum width of `5ch` to keep its outline steady as digits change. Longer minute values can expand the timer.
- Uppercase eyebrows and labels use letter spacing; body copy and hints use normal sentence case.
- Card phrases can wrap **between** words, but individual words remain intact. Oversized words shrink to fit the available width.

### Components

- Standard buttons have a minimum height of `44px`, `11px` corner radius and bold text. Large buttons are at least `52px`; small buttons are at least `36px`.
- Primary buttons are dark green, accent buttons lime, success buttons green and destructive buttons red. Secondary buttons use a white fill and border; ghost buttons are transparent.
- Hovering a button lifts it by `1px`; disabled buttons have reduced opacity.
- Standard panels use a `22px` radius, light border, off-white background and soft shadow. Inputs use a `10px` radius and `45px` minimum height.
- The **SI** brand mark is a lime rounded square; compact headers use the smaller version.
- A toast appears at the bottom right for brief mentor feedback, including timer completion and errors.

## Screens

### Session-wide attention pause

- **Pause session / Resume session** sits beside the mentor's session lifecycle controls. A neutral **Session paused · mentee activity blank** badge confirms the state; mentor previews and private preparation remain available.
- The whole mentee activity wrapper fades over `180ms`, leaving only the dark background and the existing logo/service header. There is no pause message or waiting animation. Inactive activity is immediately inert, its result controls are disabled, and cached card/passage text is cleared when fade-out finishes.
- Resume prepares the selected activity before gently revealing it. Rapid reversals cancel stale cleanup and continue from the current opacity. Initial paused loads and reduced-motion preferences update immediately.
- Scoring, timer start/pause and live reading cues are disabled while paused; timer duration, activity selection, card/passage preparation and private notes remain available. Visibility labels say **Session paused · prepared privately** rather than implying publication.
- Resume reveals the prepared activity regardless of its previous Show/Hide flag. Only a Taboo timer that was running before Pause restarts; reading stays untimed.
- Each screen has its own restrained service badge: **Connected**, **Connected · polling fallback**, **Reconnecting** or **Offline**. Offline uses the existing warning palette; normal rendering never overwrites connection state. The separate mentor-side mentee-presence badge remains unchanged.

### Reading aloud

- The mentor activity selector switches between Taboo and Reading on the existing session link. Reading hides Taboo controls and scores and pauses its timer.
- A two-column mentor panel contains a passage chooser/editor and pronunciation guidance/actions. It collapses to one column below `700px`.
- The selected passage always remains visible to the mentor in a scrollable preview. Editing a draft does not publish it. Show/hide controls explicitly govern the mentee view.
- The reading header places Show passage / Hide passage next to a Visible to mentee / Hidden from mentee status. Visibility statuses use muted plain text and a small dot, without a filled pill, border or button styling; only actions are buttons. The Taboo panel uses the same distinction for its Hide Taboo card / Show Taboo card control in a separate Mentee view row, distinct from mentor preview controls.
- A hidden Taboo card is replaced by a calm Card hidden message, with the result buttons unavailable. Existing timer/score displays remain. The card and actions fade over `180ms` using the shared visibility helper; reduced motion is respected. Each newly drawn card is shown automatically.
- Passage show/hide is sequential: the current title/text or waiting message fades out over `180ms`, then its replacement fades in over `180ms`, without overlapping text. Both occupy the same grid cell to avoid pushing each other down. Passage text is cleared only after fading out; rapid reversals retain the latest requested content and continue from the current opacity. Initial loads and reduced-motion preferences use immediate visibility changes.
- **Center on mentee screen**, above the mentor's selected passage, sends a one-time request to center the highlighted sentence in the mentee viewport, including when already visible. Highlight changes alone do not scroll. The button is disabled without a shown passage/highlight, while paused, after ending, and during reading updates. Centering uses smooth scrolling (instant with reduced motion), respects page boundaries and never moves keyboard focus. Short-lived, passage-scoped requests work through Realtime/polling, do not replay on joining/reconnecting, and wait for the passage to become visible if its show transition is still running.
- The mentee reads an off-white panel (`#fffdf7`) with dark green text (`#183629`), a maximum width of `880px`, responsive padding and `24px` rounded corners.
- Passage text preserves whitespace, wraps long content, uses responsive `1.05rem`-`1.3rem` text and `1.9` line height. The mentee passage starts one text-line below its title (`1.9em` spacing).
- Mentor sentences are keyboard-operable buttons with pressed states; mentee sentences are non-interactive spans. The selected sentence uses `--reading-highlight: #e8f4b8` and an `180ms` background transition.
- Slow down, Pause at punctuation and Good pace appear as quiet green/lime status cues in a reserved sticky strip at the top of the reading panel. It remains at the viewport top while the passage scrolls, with an opaque paper background separating it from the text moving underneath. Sending a cue never scrolls or moves focus. Cue opacity transitions take `220ms`; cues expire six seconds after sending, including delivery delay.
- Each newly sent cue gently pulses twice: `1400ms` per cycle, `ease-in-out`, a `2.5%` scale increase and a soft green halo. Repeated sends restart the pulse; hiding, pausing or disconnecting cancels it. Cues use a polite live region. Sentence/cue motion is effectively removed for reduced motion. Joining or reconnecting does not replay previous cues.
- Private feedback has optional labelled rubric choices for clarity, pronunciation and pacing plus passage notes. Feedback stays separate from Taboo scores.
- Workbook pronunciation focus and challenge words are mentor-view content, not part of mentee public state. Static workbook assets are inspectable; this is not a confidentiality guarantee.

### Landing page

- A large dark-green hero presents the brand, headline and mentor sign-in action.
- Mentees can paste a session link or ID to join without an account.
- A four-item feature strip appears below the hero.

### Mentor console

The console contains sign-in, session setup and live-session views. Setup includes the mentee name, theme, difficulty and timer duration.

During a session, the mentor sees:

- A shareable mentee link and **Start session** control.
- A rounded mentee connection badge beside the launch controls: green dot, soft green background and **Mentee · Connected** when at least one mentee tab is connected through Realtime Presence; neutral styling for not connected or unavailable. This is separate from the mentor's database connection status.
- A card preview, hidden by default for each new card. **View forbidden words** reveals only the forbidden list; **View words** reveals the target, category and model explanation too.
- **Show clue / Hide clue**, controlling the mentee's hint.
- **Correct**, **Skip**, **Taboo** and **Next card** controls.
- The round timer, custom duration, **30s / 20s / 10s** shortcuts, start/pause/reset and mentee timer visibility controls.
- Live theme and difficulty controls, score, observations, notes, exports and an expandable custom-card library.
- After ending a session, a lime **New session** button appears next to the disabled **End session** button. It saves any unsaved notes and returns to the setup form without signing out; the ended session remains saved.

### Mentee screen

- Before play, a personalised, activity-neutral welcome appears on a dark background with the animated waiting indicator. It promises the next activity rather than a first word/card; no activity rules appear here.
- Entering Taboo or Reading aloud for the first time opens a separate introduction with a lime **Continue** button. A softly bordered rules panel matches the existing green visual language; heading sizes range from `2.4rem` to `4.5rem`.
- Introductions contain no timer, scores, cards, passages or live cues. Dismissal is remembered per session/activity across reloads in the same browser tab; it is not a shared readiness signal.
- Focus moves to the introduction heading on entry, not on polling updates. Continue opens the latest activity view. Session Pause blanks the introduction with the rest of the activity area; completion takes precedence.
- The live view has a theme pill, an optional timer, a vertically arranged game card, **Guessed** and **Taboo** buttons, and round/correct counters.
- The light card shows the target prominently, followed by a red divider and vertically stacked forbidden words. The optional **Hint** sits in a soft green box.
- The mentee does not see the difficulty label. The hint appears only when the mentor shows it and resets to hidden on a new card.
- After a result is submitted, the action buttons are disabled while the mentor console processes the result and advances the card.

## Timer behavior

- The mentee timer starts hidden in a new session. The mentor can show or hide it independently.
- Activity switches leave the Taboo timer stopped. Introduction Continue buttons do not start a timer; explicit mentor timer commands and session-wide Pause/Resume retain their existing behavior.
- A time shortcut or custom duration starts the timer and shows it to the mentee. Selecting another duration while the timer is running adds time.
- On a new card, the timer resets to its configured duration. If it is visible and timed, it starts again; its visibility is preserved.
- The mentee timer updates locally between session refreshes and resynchronizes with the mentor. On disconnection it displays the last received time.
- Both screens show a warning while a running timer has **1–5 seconds** remaining and a time-up state at **0**. Untimed sessions do not show these alerts.

## Motion and interaction

| Interaction | Effect | Timing |
| --- | --- | --- |
| Button hover | Moves upward by `1px`; background and border can transition | `150ms`, ease |
| Loading | Spinner rotates continuously | `1s` per rotation |
| Waiting screen | Two expanding, fading rings; second ring starts halfway through the cycle | `2.4s`, `1.2s` stagger |
| Mentor card and mentee timer show/hide | Fade in or out | `180ms`, ease-out |
| Hint show/hide | Fades while its container expands or collapses, avoiding a sudden card-height jump | `320ms`, ease-out |
| New mentee card | Perspective flip from 78 degrees with a small scale and opacity change | `650ms`, cubic-bezier |
| Mentee timer shown | Brief pulse and outer glow | `900ms`, ease-out |
| Last five seconds | Subtle repeated scale pulse on both timers | `1s` per cycle |
| Time reaches zero | One scale accent; warning colors remain while the timer is at zero | `600ms`, ease-out |
| Correct/Guessed | Small decorative sparks near the action buttons on both screens | `700ms`, with `80ms` stagger |
| Mentor toast | Fades and slides upward | `200ms` transition |

Visibility transitions handle rapid reversals. The mentor preview is reset when the card changes, and a previous hint is cleared when hidden. The correct-result celebration is tied to a successfully recorded result or a confirmed score increase, rather than a failed action.

## Responsive behavior

- The landing shell is capped at `1200px`; the mentor shell is capped at `1320px`; the mentee game area is capped at `440px`.
- At **820px and below**, the setup, control, lower and custom-card grids become single-column; card-action buttons become a two-column grid.
- At **520px and below**, the landing hero fills the viewport, mentor controls stack, the live timer/challenge controls become one column, and panel/card padding and radii are reduced.
- Mentee content uses flexible widths, scaled headings and intact words to fit narrower screens.

## Accessibility and states

- Buttons and controls have visible keyboard focus outlines; forms use associated labels.
- Dynamic connection, action and hint messages use live regions where defined. Decorative elements are non-interactive.
- The `prefers-reduced-motion: reduce` setting reduces CSS animation/transition duration and iteration. JavaScript show/hide transitions become immediate.
- The countdown has a persistent warning color while running at five seconds or less and a distinct color at zero, even when motion is reduced.
- Buttons are disabled when their action is unavailable; error and connection states provide text feedback.

## Implementation references

- [Styles, palette, breakpoints and CSS animations](assets/styles.css)
- [Shared animation, timer and text-sizing helpers](assets/common.js)
- [Mentor markup](admin.html) and [mentor interactions](assets/admin.js)
- [Mentee markup](engineer.html) and [mentee interactions](assets/engineer.js)
- [Landing page](index.html)
- [Setup, deployment and operational details](README.md)
