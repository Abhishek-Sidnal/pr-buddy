# PR Buddy — Design system

The rules every screen of the dashboard follows. The visual direction, Console, was chosen in
[ADR 0002](ADR/0002-visual-direction-console.md). How the dashboard works is in
[DESIGN-DASHBOARD.md](DESIGN-DASHBOARD.md).

## 1. Principles

1. Findings are the product. No decorative charts, no marketing cards.
2. Hierarchy comes from type, spacing and alignment before colour.
3. Show evidence: rule, severity, file, line, explanation, suggested action.
4. Keep the overview calm; detail appears when a review or finding is opened.
5. Honest AI: suggestions from a model are labelled, kept apart, and never called verified.
6. Every empty state says what is missing and what to do next.
7. Nothing on screen is fake: no sample data, no control that does nothing.
8. Areas are panels: a surface one step above the page inside a hairline. There is one shadow,
   under the command palette, and one gradient, the light behind the front page's headline
   (D-153). There are no blurs and no images.
9. Everything can be done from the keyboard, and with a finger.

## 2. How the system is enforced

`apps/web/src/styles/tokens.css` is the only file with raw values. `app.css` uses its tokens, and
components use the classes in `app.css`; there are no inline styles, which the
Content-Security-Policy would refuse. `apps/web/tests/styles.test.ts` reads both files and fails
when:

- `app.css` has a colour, a duration, an easing, a `z-index`, a font size, a line height, a letter
  spacing, a weight or a space of its own. For spaces, 0, 1px and percentages are allowed.
- a token is used that does not exist;
- the layout changes at a width that section 5 does not list;
- something moves that section 7 does not allow;
- a rule for one of the preferences in section 8 is missing;
- the two copies of the dark theme differ;
- a pair of colours in section 3 has less contrast than it needs, in either theme.

A new value is a new token, added there and here.

## 3. Colour

| Token                    | Role                                    | Dark      | Light     |
| ------------------------ | --------------------------------------- | --------- | --------- |
| `--color-bg`             | Application background                  | `#0b0d12` | `#f7f7f9` |
| `--color-surface`        | Panels, controls, the palette           | `#11141b` | `#ffffff` |
| `--color-surface-raised` | Hover, current and highlighted rows     | `#171b24` | `#f0f0f4` |
| `--color-border`         | Hairlines between areas and rows        | `#1f2430` | `#e3e4ea` |
| `--color-border-strong`  | Lines that group, not controls          | `#2b3240` | `#cfd2db` |
| `--color-border-control` | Edge of a button, field or option       | `#667080` | `#7f8593` |
| `--color-text`           | Primary text                            | `#e9edf3` | `#14161b` |
| `--color-text-secondary` | Supporting text and labels              | `#9aa4b2` | `#5b6270` |
| `--color-accent`         | Primary action, current place, selected | `#8f7dff` | `#5b47e0` |
| `--color-on-accent`      | Text on the accent                      | `#0b0d12` | `#ffffff` |
| `--color-focus`          | Focus ring                              | `#b3a6ff` | `#5b47e0` |
| `--color-success`        | Completed                               | `#4cc38a` | `#1a7f52` |
| `--color-warning`        | Medium severity, caution                | `#f2c14e` | `#8a5a00` |
| `--color-danger`         | Critical severity, failed               | `#ff6b6b` | `#c0362c` |
| `--color-info`           | Low severity, information               | `#5aa9ff` | `#1f5fbf` |

Derived from these with `color-mix`, so that they follow the theme: `--color-severity-high` (half
danger, half warning), `--color-accent-hover`, and the `-soft` backgrounds of pills and selected
options (12 % of the colour on the surface).

`--color-border-control` exists because neither border colour reaches the 3:1 that the edge of a
control needs. The other two are decoration: nothing depends on seeing them.

### Contrast

Computed with the WCAG 2 formula by the test. Text needs 4.5:1; the edge of a control, the focus
ring and a dot need 3:1.

| Foreground       | Background                    | Needs | Light | Dark  |
| ---------------- | ----------------------------- | ----- | ----- | ----- |
| `text`           | `bg`                          | 4.5   | 16.91 | 16.54 |
| `text`           | `surface`                     | 4.5   | 18.10 | 15.68 |
| `text`           | `surface-raised`              | 4.5   | 15.92 | 14.67 |
| `text`           | the lowest of the `-soft` set | 4.5   | 15.10 | 12.39 |
| `text-secondary` | `bg`                          | 4.5   | 5.73  | 7.71  |
| `text-secondary` | `surface`                     | 4.5   | 6.13  | 7.31  |
| `text-secondary` | `surface-raised`              | 4.5   | 5.39  | 6.83  |
| `on-accent`      | `accent`                      | 4.5   | 6.14  | 6.06  |
| `on-accent`      | `accent-hover`                | 4.5   | 7.10  | 6.90  |
| `success`        | `bg`                          | 4.5   | 4.67  | 8.77  |
| `border-control` | `bg`                          | 3     | 3.46  | 3.88  |
| `border-control` | `surface`                     | 3     | 3.70  | 3.68  |
| `border-control` | `surface-raised`              | 3     | 3.25  | 3.44  |
| `focus`          | `bg`                          | 3     | 5.73  | 9.08  |
| `focus`          | `surface`                     | 3     | 6.14  | 8.61  |
| `focus`          | `surface-raised`              | 3     | 5.40  | 8.05  |
| `accent`         | `bg`                          | 3     | 5.73  | 6.06  |
| `accent`         | `surface`                     | 3     | 6.14  | 5.74  |
| `accent`         | `surface-raised`              | 3     | 5.40  | 5.37  |
| `text-secondary` | `neutral-soft`                | 3     | 5.19  | 6.07  |
| `success`        | `success-soft`                | 3     | 4.26  | 6.83  |
| `warning`        | `warning-soft`                | 3     | 5.00  | 8.67  |
| `severity-high`  | `high-soft`                   | 3     | 4.98  | 6.89  |
| `danger`         | `danger-soft`                 | 3     | 4.61  | 5.69  |
| `info`           | `info-soft`                   | 3     | 5.11  | 6.23  |

### Themes

Light, dark and system. The choice is kept in the browser's local storage and applied as
`data-theme` on the root element; "system" follows `prefers-color-scheme`. Switching needs no
reload: the old colours fade into the new ones where the browser can do that.

## 4. Type

| Use                        | Tokens                                | Size        | Weight | Line height | Tracking |
| -------------------------- | ------------------------------------- | ----------- | ------ | ----------- | -------- |
| Front page headline        | `--text-display`, `--leading-display` | 32 to 64 px | 600    | 1.08        | -0.035em |
| A figure                   | `--text-figure`, `--leading-title`    | 28 px       | 600    | 1.25        | -0.02em  |
| Page title                 | `--text-title`, `--leading-title`     | 24 px       | 600    | 1.25        | -0.02em  |
| Front page lead            | `--text-lead`                         | 18 px       | 400    | 1.6         | normal   |
| Section heading            | `--text-heading`, `--leading-heading` | 16 px       | 600    | 1.4         | -0.02em  |
| Body                       | `--text-body`, `--leading-body`       | 14 px       | 400    | 1.6         | normal   |
| Supporting text and labels | `--text-support`, `--leading-support` | 13 px       | 400    | 1.5         | normal   |
| Code, IDs, paths           | `--font-mono`, `--text-code`          | 13 px       | 400    | inherited   | normal   |
| Column and fact labels     | `--text-label`, `--tracking-label`    | 12 px       | 500    | inherited   | 0.05em   |

- Geist Sans in 400, 500 and 600, and Geist Mono in 400 and 500; the latin subset, bundled, with
  the system's fonts behind them. Both are under the SIL Open Font License 1.1.
- There is one page title size and one section heading size. Nothing is smaller than 13 px, except
  the labels of columns, figures and facts: 12 px, in capitals, medium weight and spaced apart.
- Numbers use tabular figures, so columns and counters line up.
- Sizes are in `rem`, so they follow the person's own text size.

## 5. Layout

Spaces are steps of 4 px: `--space-1` 4, `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24, `-8` 32,
`-10` 40, `-12` 48, `-16` 64, `-24` 96. Radii: `--radius-small` 6, `--radius` 8, `--radius-large`
12 and `--radius-pill`. Lines: `--line` 1 px, `--line-strong` 2 px. Layers: `--layer-behind`
(the light behind the headline), `--layer-sticky`, `--layer-dialog`, `--layer-skip-link`; there
are no others. One shadow: `--shadow-overlay`, under the command palette.

| Size                     | Token                                      | Value         |
| ------------------------ | ------------------------------------------ | ------------- |
| Control                  | `--control-height`                         | 36 px         |
| Table row, at the least  | `--row-height`                             | 40 px         |
| Either, for a finger     | the same, under `pointer: coarse`          | 44 px         |
| Sidebar                  | `--sidebar-width`                          | 232 px        |
| Facts beside findings    | `--facts-width`                            | 288 px        |
| Content; the review page | `--content-width`, `--content-width-wide`  | 1216; 1408 px |
| Public pages             | `--public-width`                           | 1088 px       |
| Running text; fields     | `--prose-width`, `--field-width`           | 704; 448 px   |
| Palette                  | `--palette-width`, `--palette-list-height` | 576; 448 px   |

### Breakpoints

| Name    | Width           | Measured on            | What changes                                                                        |
| ------- | --------------- | ---------------------- | ----------------------------------------------------------------------------------- |
| desktop | 64rem (1024 px) | the window             | The navigation is a sidebar; below, a compact bar on top                            |
| split   | 44rem (704 px)  | the page               | Section titles stand beside their content; the public header shows its privacy link |
| wide    | 56rem (896 px)  | the page, or the table | Tables are tables; the review's facts stand beside its findings and stay in view    |

`split` and `wide` are container queries: they ask how much room the content has, not how large
the window is, so the sidebar and page zoom are counted.

### The page

Every page is a `PageHeader`, then sections with one distance between them. Settings, privacy and
the front page use `SplitSection`: the title in a column on the left and the content on the right.
The scrollbar is the dashboard's own, on the page and on every area that scrolls: thin, a thumb in
`--color-border-control` and no track. Its room is kept on every page (`scrollbar-gutter: stable`), so
a long page does not sit further left than a short one. No page scrolls sideways at any width from 320 px. Only the row of links on a small screen
scrolls, within itself.

## 6. Components

In `apps/web/src/components/`, except the shell (`src/shell.tsx`). Reuse them; do not restyle
one-off copies. One component has one set of classes.

| Component                      | Use                                                                                                                                               | On a small screen                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `Shell`                        | Sidebar: name, commands, navigation, privacy, account                                                                                             | A bar with the same parts, and a row of links that scrolls until the current page is in it                          |
| `PublicPage`                   | Header and footer for a visitor who is not signed in                                                                                              | One line: the name and sign-in; the privacy link is in the footer                                                   |
| `CommandPalette`               | Section 9                                                                                                                                         | As wide as the screen, less a margin                                                                                |
| `PageHeader`                   | Title, one-sentence description, at most one primary action                                                                                       | The action goes under the title                                                                                     |
| `SplitSection`                 | A titled section of a long page                                                                                                                   | The title goes above the content                                                                                    |
| `Figures`, `Figure`            | Counts in one panel divided by hairlines; one that leads to a list is a target as large as its cell. `hasLongValues` for numbers with many digits | Two in a row; with `hasLongValues`, as many as fit without cutting a number                                         |
| `DataTable`                    | Every table                                                                                                                                       | Each row is a block: its `lead` and `aside` cells on the first line, then each other value beside its column's name |
| `ReviewTable`                  | Every list of reviews; a `DataTable`                                                                                                              | The same                                                                                                            |
| `Button`, `ButtonLink`         | `primary` (one per page at most), `secondary`, `quiet`                                                                                            | 44 px tall for a finger                                                                                             |
| `TextField`, `SelectField`     | A label, a control and its hint                                                                                                                   | Full width                                                                                                          |
| `StatusBadge`, `SeverityBadge` | A pill: a coloured dot and a word                                                                                                                 | The same                                                                                                            |
| `SourceLabel`                  | "Deterministic rule" or "AI suggestion, not verified"                                                                                             | The same                                                                                                            |
| `RunnerLabel`                  | "Reported by a runner", under the time of a review this service did not make                                                                      | The same                                                                                                            |
| `Notice`                       | Something that needs attention, with a line in its tone at the left                                                                               | The same                                                                                                            |
| `Disclosure`                   | Detail few people need                                                                                                                            | The same                                                                                                            |
| `EmptyState`                   | What is missing and the next useful action                                                                                                        | The same                                                                                                            |
| `ErrorState`                   | Failure, sign-in ended, not found; a retry where it helps                                                                                         | The same                                                                                                            |
| `LoadingState`                 | A skeleton in the shape of what is coming, with a label                                                                                           | The shape follows                                                                                                   |
| `DataHandling`                 | What is stored beside what is never stored; the only copy                                                                                         | One under the other                                                                                                 |
| `ExternalLink`                 | A link to GitHub; plain text when the stored value fails its check                                                                                | The same                                                                                                            |
| `Icon`                         | One stroke style, 16 px, always decorative beside text                                                                                            | The same                                                                                                            |

A table keeps its roles when it is shown as blocks, so a screen reader still finds rows and cells.
A column says where its cell goes in a block with `stacked`: `lead` for what names the row, `aside`
for how it ended. A table has columns only from 56rem of its own width, where a repository's name
and a time fit on one line each.

### The review page

Facts about the review are one panel: beside the findings and in view while they scroll, or above
them when there is no room. What was reviewed comes first, then the counts as a list: the kind on
one side, its number on the other, and a count of none in the quieter colour. Findings are grouped by severity. A finding is a row that opens in
place; one is open at a time, and the address says which. AI suggestions are a separate block with
a dashed border and the words "AI suggestion, not verified".

### Status and severity

| Meaning   | Colour token             |
| --------- | ------------------------ |
| Critical  | `--color-danger`         |
| High      | `--color-severity-high`  |
| Medium    | `--color-warning`        |
| Low       | `--color-info`           |
| Completed | `--color-success`        |
| Skipped   | `--color-text-secondary` |
| Failed    | `--color-danger`         |

The word is always there and is always in the text colour. The dot only makes it quicker to find.

### Onboarding

A step shows its state in words (Done, Next, Later, Optional), never by colour alone. Only the
next step has an accent border, and only it may carry a main action. On the front page, installing
is the main action only when the service knows where its app is installed.

### States of a control

| State         | Rule                                                                               |
| ------------- | ---------------------------------------------------------------------------------- |
| Rest          | A `--color-border-control` edge, or the accent for the primary button              |
| Hover         | A change of surface or border                                                      |
| Focus-visible | A 2 px ring in `--color-focus`, offset 2 px; inside the edge for a row             |
| Active        | Pressed to 98 % at once, and back when released; a row changes its surface         |
| Disabled      | Dimmed, no hover, no press                                                         |
| Busy          | Disabled, and says what it is doing. The width is kept, so nothing beside it moves |

Buttons name what they do: "Open on GitHub", "Show older reviews", "Sign out".

## 7. Motion

Motion answers an action or shows where something came from. Nothing moves to decorate.

| Token                | Value                        | Used for                                                    |
| -------------------- | ---------------------------- | ----------------------------------------------------------- |
| `--duration-fast`    | 100 ms                       | A press, a row's hover                                      |
| `--duration-base`    | 140 ms                       | Hover and selection of controls, the navigation's marker    |
| `--duration-panel`   | 180 ms                       | The palette, an opening finding, a chevron, a page arriving |
| `--duration-theme`   | 200 ms                       | One theme fading into the other                             |
| `--duration-shimmer` | 1600 ms                      | The light that passes over a skeleton                       |
| `--ease-out`         | `cubic-bezier(0.2, 0, 0, 1)` | Everything that arrives or answers                          |
| `--ease-exit`        | `cubic-bezier(0.4, 0, 1, 1)` | What leaves                                                 |
| `--press-scale`      | 0.98                         | A pressed button                                            |

- Only transforms, opacity and colours change. The one exception is the height of an opening
  finding, a grid row from `0fr` to `1fr`.
- What opens closes the same way. What is closing cannot be reached with the keyboard.
- "Copy path" becomes "Copied" with a check for 1.5 seconds, and is announced.
- A page arrives: its blocks fade in and rise 8 px, one shortly after the other. It shows that
  the content is new; with reduced motion they are simply there.
- A figure that leads to a list shows an arrow when it is pointed at or has the focus.
- The highlight in the palette does not animate: it must keep up with a held arrow key.

## 8. What a person asked their device for

| Preference                     | What the dashboard does                                                    |
| ------------------------------ | -------------------------------------------------------------------------- |
| `prefers-reduced-motion`       | No movement, no press, no shimmer. The fade between themes stays           |
| `prefers-reduced-transparency` | The backdrop of the palette is solid                                       |
| `prefers-contrast: more`       | Stronger lines, supporting text in the text colour, a line round each pill |
| `prefers-color-scheme`         | The theme, until one is chosen                                             |
| `pointer: coarse`              | Controls, rows and links that stand alone are at least 44 px tall          |

A link inside a sentence keeps the height of its line.

## 9. Command palette

Ctrl+K or Cmd+K opens it from every signed-in page, and so does the "Commands" button, which shows
the shortcut. The same keys, Escape or a press outside close it.

- It lists the destinations of the navigation, the privacy page, the themes that are not in use,
  and "Sign out". "Service" is there for an operator only. Destinations come from
  `src/navigation.ts`, as the navigation's do, so the two cannot differ.
- It does not search reviews or repositories: there is no route for that, and it lists nothing it
  cannot do (D-058, D-149).
- Every word typed must match a command's name or group. The number of matches is announced.
- Arrow keys move and wrap around; Enter runs; the pointer highlights what it is over.
- It is a modal `dialog` with a combobox and a listbox. The focus stays in it, and goes back to
  where it was when it closes, or to the content of the page it opened.

## 10. What the dashboard does not have, and why

Left out rather than shown as controls that do nothing.

| Item                                          | Why it is absent                                                           |
| --------------------------------------------- | -------------------------------------------------------------------------- |
| Pull request queue                            | PR Buddy stores reviews, not GitHub's list of open pull requests           |
| Pull request title, author, branches          | Never stored (D-031)                                                       |
| Diff or code snippet beside a finding         | No source code is stored (D-031, D-035)                                    |
| Text of AI suggestions                        | Not stored (D-046); the record and a pointer to the pull request are shown |
| "Re-run review"                               | The dashboard is read-only (D-056); a push or a webhook redelivery re-runs |
| Rules page with switches, repository settings | Configuration lives in `.github/pr-buddy.json` (D-056)                     |
| Onboarding with repository selection          | Installing the app and choosing repositories happens on GitHub             |
| Search and filters by author or title         | Not stored; history filters by outcome only                                |
| Search in the command palette                 | The read API has no search                                                 |
| Charts and trends                             | Usage by day is a table of numbers that can be read exactly                |
| What AI reviews cost                          | The service knows no prices (D-164); usage is shown in requests and tokens |
| Quotes, logos, customer numbers               | There are none that could be shown truthfully                              |
| Component showcase route                      | Would ship sample data in the production bundle                            |

## 11. Definition of done for a screen

- Uses tokens and shared components; the style sheet test passes.
- Works in the dark and the light theme, with the contrast of section 3.
- Has loading, empty, error and not-found states where they apply.
- Has no dead control and no sample data.
- Works with the keyboard, with a visible focus ring and accessible names.
- Has no sideways scroll at 320, 360, 480, 768, 1024, 1280, 1536 and 1920 px, nor at 200 % zoom on
  a 1280 px screen, with long names and paths.
- Respects reduced motion, reduced transparency and increased contrast.
- Tests, lint, type-check and build pass.
- Was looked at in a browser, or the report says that it was not.
