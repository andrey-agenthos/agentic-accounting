# 09 · Design system foundations

> **Decision (2026-12-07): the visual design is fresh.** The look of the current `freelancing-app-web` is a reference for the content to be shown, not a style to port, and commerce's admin look is not copied either. This file fixes what the build can rely on **now** and what the design phase must deliver. Layout and behaviour of tables are defined in 07 and are independent of the final look.

## 9.1 Fixed now (from the business spec and this tech spec)
| Item | Value |
|---|---|
| Text typeface | **Inter** (variable, self-hosted) |
| Figures typeface | **JetBrains Mono** 400/500/600, tabular digits, token `--font-figures`; same file embedded in PDFs (business 21.1) |
| Figure sizes | 12 (table meta), 14 (table), 16 (input), 20 (card), 28 (drawer amount), 44 (hero) |
| Formats | `1.234,56 KM`, `dd.MM.yyyy`, month names per locale, `−` minus |
| Status semantics | Eight tokens: neutral, info, sent, progress, warning, danger, success, muted (business 21.3); one map in code, one unit test |
| Chart semantics | Income = green family, expenses = red family, limit line = amber, projection = dashed |
| Controls | shadcn/ui on Radix, Tailwind v4, lucide-react (FE-48a) |
| Themes | Token architecture supports light and dark from day one (CSS variables); whether dark ships in the MVP is a design decision (see 9.3) |
| Accessibility | WCAG 2.1 AA, status never by colour only, focus ring ≥ 2 px with 3:1 contrast |
| Responsive | ≥ 1024 full; 768-1023 drawer nav; < 768 card lists |

## 9.2 Token architecture (so the fresh design drops in without code changes)
Three layers, as in the design-system practice: **primitive** (raw colour ramps, spacing, radii, shadows) → **semantic** (`--bg-surface`, `--bg-subtle`, `--fg`, `--fg-muted`, `--border`, `--accent`, `--ring`, `--status-*`, `--money-in`, `--money-out`) → **component** (`--grid-header-bg`, `--grid-row-hover`, `--grid-row-selected`, `--grid-cell-focus`, `--grid-pinned-shadow`, `--grid-footer-bg`, `--grid-header-h`, `--grid-footer-h`, `--row-h-compact|comfortable|spacious`).
- Defined in `packages/ui/src/tokens.css`, wired into Tailwind v4's `@theme`. Components use only semantic and component tokens; no raw hex, no arbitrary px (FE-50).
- Changing the visual identity later = editing `tokens.css` and the font files, not components. The grid, filter builder and StatusBadge are built **token-first** so they restyle with the design.

## 9.3 The design phase must deliver (open, blocks only visual polish, not engineering)
1. Brand direction, colour ramps (neutral + one accent), semantic and status tokens (light, and dark if shipped), chart palette.
2. Shell: navigation pattern for two audiences (accountant with SP context switcher; SP workspace), page header anatomy, drawer anatomy, empty/error/loading states.
3. **Data grid visual spec:** header, footer, row densities, pinned-column shadow, focus cell ring, selection, inline-edit cell, resize handle, sort indicators, filter chips, bulk bar, views menu.
4. Review-queue screen (keyboard-first), monthly overview, SP dashboard hero (limit progress, current-month difference), invoice drawer, PDF and email templates.
5. Decision: dark theme in MVP or later.
Until delivered, the build uses neutral placeholder tokens marked `/* PLACEHOLDER */` in `tokens.css`, with two brand colours taken from the logo: the **accent** is the logo's ink (`#14151a`; near-white in dark mode) and the **highlight** is the logo's amber dot (`#f2a541`, dark text on it); every screen is verified in Storybook-less visual tests, so replacement is a token swap.

## 9.4 Component inventory (packages/ui)
Primitives (shadcn): Button, Input, Textarea, Checkbox, RadioGroup, Switch, Select, Combobox (Popover+Command), DatePicker (react-day-picker), DateRangePicker, Tabs, Dialog, Sheet (drawer), AlertDialog, DropdownMenu, Popover, Tooltip, Toast (sonner), Skeleton, Progress, Badge.
Domain-neutral composites: **DataGrid**, **FilterBuilder + chips**, **ViewsMenu**, **DisplayMenu**, **BulkBar**, StatusBadge/StatusSelect (pill trigger, pills in menu), PageHeader, EntityPicker, JobTracker, ConfirmDialog (typed confirmation for destructive bulk), EmptyState, SPContextSwitcher.
Figures family: `Figure`, `Money`, `DateText`, `Percent`, `Code`, `MoneyInput`, `DateInput` (business 21; lint-enforced).
Charts: Recharts wrappers with tokenized colours and figure-font axes/tooltips.

## 9.4a Email look (packages/email)
Every email is drawn by one frame (`EmailShell` in `packages/email/src/layout.tsx`); colours are the light tokens written out as hex in `packages/email/src/brand.ts` (mail clients read no CSS variables), so a palette change is made in both files.
- **platform** (sign-up code, invitations, access requests, obligations, notifications, export): a white card (radius 14, 1 px line) on the app background, the logo PNG at the top of the card (`apps/web/public/brand/tabula-logo-email.png`, 117 × 32 at 4x, served from `WEB_ORIGINS[0]`; the word "tabula" in text when the origin is unknown), and under the card the footer line with the amber dot.
- **Firm logo:** mail the firm sends to its SPs (obligations, the SP invitation, notifications to SP users and the SP's contact address) carries the firm's logo in place of Tabula's when the firm has set one (Settings → Biro, `firm_settings.logo`, PNG or JPEG data URL up to 200 KB, migration 0037). It goes with the mail as an inline attachment (`cid:firm-logo`), fitted into 200 × 48 without upscaling, because Gmail and Outlook drop `data:` images. Without a firm logo the Tabula logo stays; the Tabula footer line stays either way. Mail to firm members and Tabula's own mail (sign-up, access requests) always carry Tabula's logo.
- **plain** (an SP's own mail to its customers: invoices, reminders): the same card and typography, no logo and no Tabula footer.
- The link the reader is meant to follow is a button in the logo ink (`ActionBlock`), with the raw link in small grey text under it; side notes (validity, notification settings) are small and grey (`muted`). Tables: grey header, tabular figures, bold total row on grey. Light only (`color-scheme: light only`). The plain-text part never changes with the design.

## 9.5 Visual testing
Playwright screenshot tests of the grid (default, resized, pinned, focused cell, selected, footer), drawer, dashboard, PDF first page and one email, in `ba` and `en`, light (and dark if shipped). Business AC-21.1/21.2/21.3 are automated here.
