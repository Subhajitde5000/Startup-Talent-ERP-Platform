---
name: forma-warm-bento-ui
description: Use when redesigning, restyling or building any page or component of the Forma (Startup & Talent ERP) Next.js app. Defines the Warm Bento sans-serif design: tokens, icons, components, page layouts, open/close animations, skeleton loading, empty states and the redesign process.
---

# Forma Warm Bento UI: design guide

In Antigravity this guide is the skill file `.agents/skills/forma-warm-bento-ui/SKILL.md`; this standalone copy is for reference. **Section 0 applies to every task.**

Use it whenever a page of the Forma platform (Next.js) is redesigned or built. The goal is a consistent, buyer-ready product: every role (startup, mentor, investor, job seeker, employer, admin) feels like the same app, including the small details: icons, open and close animations, and loading states.

This is a **redesign of structure and layout, not a CSS patch**. Rearrange sections, replace old components with the shared ones below, and rebuild the page anatomy. Do not change business logic, data fetching, API calls, auth or routes unless asked.

## 0. Protect existing work (read first, applies to every task)

- **Only edit the page, route and files named in the prompt.** Never replace, restyle, move or delete any other page, layout, route, component, hook or data file.
- **A finished or already redesigned page is never touched again** unless the prompt names it.
- **Never build example, demo or showcase pages** unless the prompt explicitly asks for one. Never overwrite an existing page to "try out" a component.
- **Check git before you start.** You must be on a feature branch (for example `ui/<page-name>`, not `main`) and the working tree must be clean. If not, stop and tell the user.
- **Shared files** (`app/globals.css`, any `layout.tsx`, shared components, nav config): add to them, do not rewrite them. If a change would alter how other pages look, list the affected pages and stop for approval before editing.
- **Edit in place with targeted changes.** Do not regenerate a whole file from scratch when it already works. Keep every existing feature, prop, route and data call unless told otherwise.
- **Backend is off limits.** Keep using the same API calls, hooks and types the page already uses. Do not change the database, API, auth or routing.
- **No demo data** anywhere (section 9).
- **At the end** run `git status`, list every file you changed, and explain any file outside the named page and `components/ui`.

## 1. Design intent

- Warm, calm, trustworthy: cream page, white cards, one forest-green action colour.
- One dark green "hero" card per page carries the single most important thing.
- Bento layout: unequal cards in a grid, big rounded corners, generous spacing.
- Every empty state tells the user the next action. Never show a dead end or a bare "0 / 0".
- Sans-serif only. No serif display fonts.
- Quiet motion and honest loading: things open and close smoothly, and the page never jumps while loading.

## 2. Tokens (in `app/globals.css`; never hard-code hex, durations or easings in components)

```css
:root {
  --fm-bg: #F5F1EA;          /* page */
  --fm-surface: #FFFDF9;     /* cards */
  --fm-border: #E6DFD2;
  --fm-track: #EFE8DA;       /* empty bars, rings, skeletons */
  --fm-ink: #1D1B16;
  --fm-muted: #6B665B;
  --fm-faint: #8A8374;       /* empty values, large text only */
  --fm-green: #1F5C46;       /* primary action */
  --fm-green-deep: #1F3D33;  /* hero card */
  --fm-green-soft: #DCEBE3;
  --fm-gold: #E9B44C;        /* current step, progress on dark */
  --fm-amber-bg: #FBEBD0;    /* attention / overdue / warning banner */
  --fm-amber-border: #F0D8AE;
  --fm-amber-ink: #7A4B00;
  --fm-cream: #F6F1E7;       /* text on dark */
  --fm-font-display: "Plus Jakarta Sans", Inter, system-ui, sans-serif;
  --fm-font-ui: Inter, system-ui, sans-serif;
  --fm-r-sm: 10px; --fm-r-md: 20px; --fm-r-lg: 24px; --fm-r-pill: 999px;
  --fm-gap: 16px;
  --fm-tap: 44px;

  /* motion */
  --fm-ease-out: cubic-bezier(0.2, 0.8, 0.2, 1);   /* things entering */
  --fm-ease-in: cubic-bezier(0.4, 0, 1, 1);        /* things leaving */
  --fm-dur-press: 80ms;     /* button press */
  --fm-dur-fast: 120ms;     /* hover, colour change */
  --fm-dur-base: 200ms;     /* dropdown, popover, tooltip, switch, tabs */
  --fm-dur-slow: 300ms;     /* modal, drawer, toast, accordion */
}
```

Load fonts with `next/font/google` in `lib/fonts.ts`: Plus Jakarta Sans (500, 600, 700, 800) and Inter (400, 500, 600), using the `variable` option. Inter is the fallback in the display stack so the ₹ sign always renders.

**Scope everything to a `.fm-app` wrapper.** Apply the font classes, `font-variant-numeric: tabular-nums` and the base styles on the `.fm-app` element rendered by the new shell, never on `html`, `body` or the root `layout.tsx`. That way pages that have not been redesigned yet look exactly as they did. Portals (modals, dropdowns, tooltips, toasts) must render inside a `.fm-app` container so they get the same fonts and tokens. Tokens are namespaced `--fm-*`, so adding them to `:root` cannot collide with existing styles.

### Type scale

| Use | Font | Size / weight |
|---|---|---|
| Page title (h1) | display | 40px / 800, letter-spacing -0.03em |
| Hero stat or stage name | display | 52px / 800, -0.035em |
| Section title | display | 20px / 700, -0.02em |
| Card title | display | 16px / 700 |
| Stat value | display | 36px / 700, -0.03em |
| Body | ui | 14px / 400, line-height 1.5 |
| Meta and labels | ui | 12 to 13px; eyebrow labels uppercase with 0.08em tracking |

## 3. Layout

- **Shell:** 76px icon rail on the left (logo, nav icons, settings, help, avatar), then `main` with `max-width: 1300px`, padding `24px 32px 48px 8px`, `gap: 16px`.
- **Page header:** small breadcrumb line (muted), h1, one-line subtitle on the left; actions on the right (search pill, notification button, one primary dark pill button).
- **Grid:** use flex-wrap rows with `flex: <grow> <shrink> <basis>` and `min-width: 0` on children so cards stack on narrow screens. A typical page is 2 to 4 rows: a hero row (2:1), a row of 3 stat cards, then a content row (1.5:1).
- Cards never touch each other: gap is always 16px.
- Responsive: everything must work at 390px width. The rail becomes a bottom bar or a menu on mobile. Tables become stacked cards.

## 4. Icons

One icon system for the whole app.

- Use **lucide-react** (install it if missing). Never mix icon libraries, never use emoji or image icons, never mix filled and outline styles.
- Wrap it in one `components/ui/Icon.tsx`: default size 20px (16 inside buttons and badges, 18 in stat tiles, 24 for empty states), `strokeWidth={1.75}`, round caps and joins, colour `currentColor`.
- Decorative icons get `aria-hidden="true"`. An icon with no visible text next to it must have an `aria-label` on its button or link.
- Keep **one icon map** in `lib/icons.ts` so the same concept always uses the same icon. Starting map: Dashboard `LayoutDashboard`, Stage toolkit `Compass`, Tasks `ListChecks`, Team `Users`, Startup profile `Building2`, Documents `FileText`, Mentor `Lightbulb`, Investors `Landmark`, Hiring `Briefcase`, Settings `Settings`, Help `CircleHelp`, Notifications `Bell`, Search `Search`, Add `Plus`, Done `Check`, Next `ArrowRight`, Open elsewhere `ArrowUpRight`, Close `X`, Expand `ChevronDown`, Revenue `TrendingUp`, Runway `Clock`, Calendar `CalendarDays`, Message `MessageSquare`, Community `MessagesSquare`, Edit `Pencil`, Delete `Trash2`, Download `Download`, Upload `Upload`, Filter `SlidersHorizontal`, More `Ellipsis`, Warning `TriangleAlert`, Info `Info`. Add to the map instead of picking icons ad hoc.
- Every nav item has a unique icon. Icon colour follows text colour: muted by default, green on the active item, cream on dark cards.
- Icon size and the text beside it align on the same baseline, with an 8px gap.

## 5. Components (build once in `components/ui`, reuse everywhere)

- **Button:** pill, min-height 44px. Variants: primary (green), dark (ink), light (cream, for use on the green hero), ghost (white with border), small outline (for row actions). A loading state shows an inline spinner, keeps the label, and disables the button.
- **Card:** white, 1px border, radius 20. Variants: large (radius 24, padding 26 to 28), hero (deep green, cream text, no border), soft (green-soft), warn (amber).
- **Stat card:** 32px tinted icon square + muted label, 36px value, one link or hint underneath. Empty value is an em dash in `--fm-faint` plus a link that says what to do.
- **Badge:** pill, 12px / 600. Variants: soft green, warn.
- **Progress bar:** 8px, rounded, track `--fm-track`. On the hero card the fill is gold.
- **Stage stepper:** 5 steps. Done = cream circle with check; current = gold circle with number and halo; upcoming = outlined circle. Connected by 2px lines.
- **Progress ring:** SVG, 150px, 14px stroke, round caps, score in the centre.
- **Checklist row:** 22px circle (done = green with check), label, optional small outline action button on the right. Rows separated by 1px lines.
- **Overlays:** Modal (dialog), Drawer (side panel), Dropdown menu, Popover, Tooltip, Toast, Accordion, Tabs. Build them on Radix UI primitives (the shadcn/ui base) or Headless UI if present in the repo, because they handle focus, keyboard and ARIA. Style them with the tokens and the motion rules in section 6.
- **Skeletons:** Skeleton, SkeletonText, SkeletonCircle, SkeletonStat, SkeletonCard, SkeletonRow, SkeletonTable (section 7).
- **Switch**, **Banner** (amber, role="status"), **Search pill**, **Avatar**, **Rail item** (44px, active = green-soft background with green icon), **Spinner**.
- **Empty state:** headline that names the purpose, one sentence on what will appear, one primary action. No sad icons.
- **Tables and lists:** rows with 1px dividers, no zebra stripes, avatar + title + meta on the left, badge and action on the right. Filter chips above the list.

## 6. Motion: opening, closing and small interactions

Motion is quiet and fast. It explains where something came from; it never decorates.

**Rules**
- Animate only `transform` and `opacity`, plus `background-color`, `border-color` and `color` for hover. Do not animate `height`, `width`, `top` or `left`. For collapsing sections animate `grid-template-rows` from `0fr` to `1fr`.
- Entering uses `--fm-ease-out`; leaving uses `--fm-ease-in` and is about 70% of the enter time. Closing must be as smooth as opening: keep the element mounted until the exit animation ends (use `data-state="open|closed"` from Radix, or Framer Motion `AnimatePresence` if it is already in the repo).
- No bounce, spring overshoot, parallax, or looping animation (only skeleton shimmer and spinners loop).
- Never block the user: animations are interruptible and the content is usable at once.
- Do not animate on every re-render. Animate on mount of a new element or on a state change the user caused.

**Spec**

| Element | Enter | Exit | Duration |
|---|---|---|---|
| Button press | scale 0.98 | back | `--fm-dur-press` |
| Hover and focus colour | colour change | | `--fm-dur-fast` |
| Dropdown, popover, select | opacity 0→1, scale 0.97→1 from the trigger side | reverse | `--fm-dur-base` in, 140ms out |
| Tooltip | opacity, 4px translate, 300ms hover delay | opacity | `--fm-dur-fast` |
| Modal | backdrop fades; panel opacity 0→1, scale 0.96→1, translateY 8px→0 | reverse, faster | `--fm-dur-slow` in, 200ms out |
| Drawer | translateX 100%→0 (left edge for left drawers), backdrop fades | reverse | `--fm-dur-slow` in, 220ms out |
| Toast | translateY 12px→0 and fade, bottom right | fade and slide right | `--fm-dur-slow` in, 200ms out; auto-dismiss 5s, pause on hover |
| Accordion and collapse | grid-template-rows 0fr→1fr plus opacity; chevron rotates 180° | reverse | `--fm-dur-slow` |
| Tabs | active underline or pill slides to the new tab | | `--fm-dur-base` |
| Switch | knob translates | | `--fm-dur-base` |
| Progress bar and ring | fill from 0 to value once on first view, ease-out | | 600ms |
| List items appearing | opacity and 8px translateY, 30ms stagger, max 8 items | | `--fm-dur-base` |
| Page content | opacity 0→1 | | 150ms |
| Mobile nav menu | slides from the edge like a drawer | reverse | `--fm-dur-slow` |

Modal example:

```css
.fm-modal-overlay[data-state="open"]  { animation: fm-fade-in var(--fm-dur-slow) var(--fm-ease-out); }
.fm-modal-overlay[data-state="closed"]{ animation: fm-fade-out 200ms var(--fm-ease-in) forwards; }
.fm-modal[data-state="open"]  { animation: fm-modal-in var(--fm-dur-slow) var(--fm-ease-out); }
.fm-modal[data-state="closed"]{ animation: fm-modal-out 200ms var(--fm-ease-in) forwards; }
@keyframes fm-fade-in  { from { opacity: 0 } to { opacity: 1 } }
@keyframes fm-fade-out { from { opacity: 1 } to { opacity: 0 } }
@keyframes fm-modal-in  { from { opacity: 0; transform: translateY(8px) scale(0.96) } to { opacity: 1; transform: none } }
@keyframes fm-modal-out { from { opacity: 1; transform: none } to { opacity: 0; transform: translateY(8px) scale(0.96) } }
```

Collapse example:

```css
.fm-collapse { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows var(--fm-dur-slow) var(--fm-ease-out), opacity var(--fm-dur-base) var(--fm-ease-out); }
.fm-collapse[data-state="open"] { grid-template-rows: 1fr; opacity: 1; }
.fm-collapse > div { overflow: hidden; min-height: 0; }
```

**Behaviour that goes with the animation**
- Modal and drawer: focus moves inside on open, is trapped, `Esc` closes, focus returns to the trigger on close, page scroll is locked, `aria-modal="true"`, a visible close button with `aria-label="Close"`.
- Dropdown: arrow keys move, `Esc` closes, closes on outside click.
- Toast: `role="status"` (or `alert` for errors), never the only place an important message appears.
- **Reduced motion:** globally disable movement for users who ask.

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
}
```

## 7. Loading: skeletons, spinners and states

The user should always see the page frame at once and never watch the layout jump.

**Skeleton rules**
- A skeleton **mirrors the final layout exactly**: same card sizes, radii, row heights and gaps as the real content, so nothing shifts when data arrives. Build each page's skeleton next to its page so they stay in sync.
- Skeleton shapes: text lines (the last line shorter), circles for avatars, rounded rectangles for cards, bars, stat values and rings. Use `--fm-track` as the fill.
- Shimmer: a soft highlight moving left to right, 1.4s, linear, infinite. With reduced motion, show a static block instead.
- Skeleton elements are `aria-hidden="true"`. The loading region has `aria-busy="true"` and one visually hidden "Loading…" line with `role="status"`.

```css
.fm-skeleton { position: relative; overflow: hidden; background: var(--fm-track); border-radius: var(--fm-r-sm); }
.fm-skeleton::after { content: ""; position: absolute; inset: 0; transform: translateX(-100%);
  background: linear-gradient(90deg, transparent, rgba(255,253,249,0.7), transparent);
  animation: fm-shimmer 1.4s linear infinite; }
@keyframes fm-shimmer { to { transform: translateX(100%) } }
@media (prefers-reduced-motion: reduce) { .fm-skeleton::after { animation: none; display: none } }
```

**Where to use what**
- **Route-level:** add a `loading.tsx` next to every `page.tsx` (App Router). It renders the real shell and the page skeleton.
- **Section-level:** wrap slow sections in `<Suspense fallback={<SectionSkeleton />}>` so fast sections appear first. For client fetching (React Query, SWR), render the same skeleton while `isLoading` is true.
- **Timing:** if loading finishes in under 200ms show nothing; once a skeleton shows, keep it at least 400ms to avoid flicker.
- **Actions** (save, submit, invite): button goes to its loading state with a spinner and a label like "Saving…", is disabled, and the result appears as a toast. Never use a full-page skeleton for an action.
- **Refresh or background update:** keep the old data on screen and show a thin progress bar at the top of the card. Do not flash the skeleton again.
- **Order of states:** loading (skeleton) → error (plain-words card with a Retry button, data is safe) → empty (EmptyState with next action) → content. Never show the empty state while still loading.
- **Images and avatars:** reserve their size (width, height or aspect ratio) and fade in when loaded.
- **Charts and rings:** skeleton circle or bar of the same size, then animate to the value once.

## 8. Page recipes (pick the closest, then adapt)

1. **Dashboard / overview:** header; hero card (what matters most + stepper or progress + a "Next up" row) beside a readiness/summary card; row of 3 stat cards; checklist card beside a soft promo or next-step card.
2. **List page (tasks, team, documents, jobs, applicants, investors):** header with primary "New" button; row of 3 to 4 stat tiles; main card with filter chips and rows; right column with a hero "next milestone / featured" card and a secondary summary card.
3. **Detail page:** header with back link and status badge; hero card with the key facts; tabbed or stacked cards for sections; sticky action area for the main action.
4. **Form or wizard:** one card per step group, progress bar at the top, one primary button at the bottom, inline validation, save-draft link.
5. **Directory (mentors, investors, candidates):** search and filter chips on top, card grid (3 columns) with avatar, name, one-line summary, 2 badges and one action; side panel for preview if the page is wide.
6. **Profile or settings:** left sub-navigation inside a card, right content cards, danger zone last in amber.
7. **Admin console:** same shell and tokens, denser tables (row padding 10px), bulk-action bar, status badges. Admin lives on its own subdomain, so skip role-switching UI.

## 9. Content rules

- Use one person and one workspace name everywhere (no mismatched names between header, greeting and avatar).
- Never show "0 of 0". If there is nothing to measure, show a next action instead.
- Empty value: em dash plus a link that fixes it. Zero tasks: say what happens when one exists.
- **No demo, sample, mock or placeholder data in the app.** Do not add a sample-data switch, seeded fake records, invented metrics, made-up names or lorem text to any page, component, story or fixture that ships. Show what the real data says. If data is missing, show the empty state.
- A new account looks empty on purpose, so make that useful: an EmptyState with one next action, or a "Getting started" checklist built from the user's real progress.
- Design previews with made-up content belong in the design tool, outside the repo, never in the app.
- A dev-only component preview (for example `app/dev/ui-kit`) is allowed only when the prompt asks for it. It must be blocked in production, not linked from any navigation, and use generic labels ("Label", "Title"), never business data.
- Currency is ₹ with Indian grouping (₹1,84,000). Dates are "30 Dec" or "Due Wed".
- Buttons say what they do ("Set exit criteria", "Report monthly burn"), not "Submit" or "Click here".

## 10. Accessibility

- Real `<button>`, `<a href>`, `<input>` with `<label>`. No clickable divs.
- Icon-only buttons need `aria-label`. Decorative SVGs get `aria-hidden`.
- Text contrast at least 4.5:1 (use `--fm-muted` or darker for small text; `--fm-faint` only for large values).
- Touch targets at least 44px. Visible focus ring: 2px green with 2px offset.
- Status is never colour only: pair colour with text ("1 overdue").
- Respect `prefers-reduced-motion` (section 6) and announce loading (section 7).

## 11. Redesign process (follow in order)

0. **Protect first** (section 0): confirm you are on a feature branch with a clean working tree, and that this is the page the prompt names.
1. **Read** the existing page and its components. List what data and actions it has. Do not drop any feature.
2. **Choose a recipe** from section 8 and write the new section order as a short list before coding.
3. **Rearrange** the page: move, merge or split sections to match the recipe. Delete old one-off styles.
4. **Rebuild** with shared components and icons from the icon map. Add a missing component to `components/ui` rather than styling inline.
5. **Add the details:** the page's skeleton and `loading.tsx`; error and empty states; open and close animation on every modal, drawer, dropdown, accordion and toast the page uses.
6. **Check** (self-review): 390px, 768px and 1440px widths; keyboard-only pass (focus trap, Esc, focus return); throttle the network to Slow 3G and confirm skeletons match the final layout with no jump; turn on reduced motion and confirm nothing moves; no console errors; no unused styles; existing tests and routes still work. Fix broken buttons and dead nav links found on the page.
7. **Report:** list files changed, components added, and anything left unfinished.

## 12. Do not

- Do not use serif fonts, gradients on cards, emoji as icons, or drop shadows heavier than a 1px border.
- Do not introduce new colours outside the tokens. Colours that must be told apart should differ in lightness, not hue alone.
- Do not use more than one dark hero card per page.
- Do not add demo, sample, mock or placeholder business data, or a sample-data switch.
- Do not edit, replace or restyle any page, layout or component the prompt does not name.
- Do not use a generic grey spinner or a blank page where a skeleton belongs.
- Do not animate layout properties, add bounce, or leave exit animations out.
- Do not rewrite backend, API contracts, auth or routing as part of a UI redesign.

## 13. Brand swap (if the client logo colours are required)

The client's logo uses yellow and black. To retheme, change tokens only: set `--fm-green` and `--fm-green-deep` to near-black (#0E0E0C), `--fm-gold` to the brand yellow (#FFC800), keep text on yellow black, and never use yellow as text on a light background. Re-check contrast after the swap, including skeleton and focus colours.
