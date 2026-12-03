---
trigger: glob
globs: "*.tsx, *.jsx, *.css"
---
# Forma UI rules (short reminder)

Protect existing work (highest priority):
- Edit only the page and files named in the prompt. Never replace, restyle or delete another page, layout or component. Finished pages are never touched again.
- Never build example or demo pages. Never overwrite an existing page to try a component.
- Work on a git feature branch with a clean tree. In shared files (globals.css, layouts, nav) add, never rewrite; ask first if other pages would change.
- No demo, sample, mock or placeholder data, and no sample-data switch. Use real data or an empty state.

When you edit UI files in this project:
- Follow the `forma-warm-bento-ui` skill (`.agents/skills/forma-warm-bento-ui/SKILL.md`). Read it before redesigning a page.
- Use design tokens (`--fm-*`). Fonts and base styles are scoped to `.fm-app`, never on html, body or the root layout.
- Use shared components from `components/ui` and icons only through `components/ui/Icon.tsx` and `lib/icons.ts`. No emoji icons.
- Every data-driven page needs a skeleton that matches its final layout. Never show an empty state while loading.
- Every modal, drawer, dropdown, popover, toast and accordion opens and closes with the motion spec in the skill. Animate only transform and opacity.
- Sans-serif fonts only. Buttons and links need 44px targets and visible focus.
- Do not change business logic, API calls, auth or routing in a UI task.
