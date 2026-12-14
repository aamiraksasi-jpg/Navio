# Project memory

## Product intent & audience

- **FiberNexa** — offline-first field app for FTTH fiber optic technicians, optimized for Android phones.
- Arabic-only UI, full RTL; brand name/logo stays in English.
- No accounts, no cloud, no maps (v1); architecture kept ready for maps later and for SQLite via Capacitor.
- Evolved incrementally on request — **never rebuilt from scratch**; user's standing rules: no deletion of pages/components/functions, no design/color/identity changes, no DB/storage swap, no data deletion, minimal root-cause fixes only, all changes must stay compatible with the current Android APK build. Each task: planned-changes summary first, then per-stage testing (typecheck, lint, production build).

## Brand personality & voice

- Professional, technical, trustworthy tooling for field technicians; Arabic UI text, English brand "FiberNexa" only.

## Visual design & UX direction

- Premium dark theme: dark navy background, dark blue cards, cyan accent; green = completed, orange = warnings, purple = statistics; white/grey text.
- Rounded cards, Lucide icons, clean typography, mobile-first with bottom nav tab bar + page header pattern.
- **No popup modals for forms**: add/edit forms are dedicated full-screen pages (title + back button top bar, scrollable content, fixed bottom action bar, safe-area aware). Settings/search-filter UIs use a bottom sheet instead of modals.
- Shared UI: full-screen form shell, call button, form fields, photo capture, status badges, confirm dialog.
- Call buttons: small green phone icon next to every displayed phone number; separate `tel:` buttons for mobile and landline.
- Validation messages in Arabic.
- **Search & Statistics page (redesigned):** minimal main surface — title, wide search bar with ⚙️ settings icon beside it, stats summary cards, then results. All advanced options (date filters, sort, field selection) live only inside the settings bottom sheet. Filter state shown as a small cyan dot on the ⚙️ icon plus a short summary line.
- Settings bottom sheet: three sections (field toggles with select-all/clear-all/defaults, date presets with conditional inputs, sort radios); scrollable max ~85vh; footer «إعادة ضبط» + «تطبيق» with preview-in-sheet.
- **Known visual bug to fix:** the settings bottom sheet overlay uses `bg-black/70`, which darkens the whole screen on Android; user wants it removed or replaced with a very light, subtle dim while keeping the sheet readable, scrollable, and in-bounds on all Android screen sizes.

## Decisions, constraints & rationale

- Vite + React + TS; Supabase removed. IndexedDB storage behind a repository pattern (swappable to SQLite via Capacitor).
- Photos stored locally, included in single backup/restore file (records + images; export/import include neighborhoods and PBO boxes, still accept old backups).
- Fault types user-manageable (no fixed enum). Neighborhoods and PBO boxes are user-manageable entities.
- Charts are pure CSS. No seed/sample data.
- Modules: `src/data` (db + repos + backup), `src/components` (shared UI + layout), `src/pages` (Dashboard, Customers, Faults, Visits, Notebook, Stats, Backup, SearchPage). Shared hook `src/hooks/usePhotoUrls.ts` auto-revokes object URLs.
- **Unified search engine (untouched by UI rework):** in-memory search over customer fields (name, mobile, landline, PBO, neighborhood/area code case-insensitive e.g. ZSD/MAD) plus linked faults. Partial matching, `useDeferredValue`, deduped results with badges naming all matching fields.
- Advanced search: text + date filters + 5 sort modes simultaneously; customers counted by **creation** date vs faults; device local timezone; real data only. Prefs persisted on-device (localStorage) with migration of prior selections.
- Prior fixes: keyboard/viewport clipping in form shell; backup includes neighborhoods + PBO boxes.
- **Capacitor prep (done):** `@capacitor/core`, `@capacitor/android`, `@capacitor/cli` installed; app name FiberNexa, appId `com.fibernexa.app`, webDir `dist`. Remaining: `npx cap add android`, Android Studio build, SQLite layer later.

## Open questions & assumptions

- Backup file format for later SQLite migration compatibility unverified.
- Map integration point (likely neighborhood/PBO coordinates) deferred.
- `tel:` links assumed to work in the Capacitor Android shell — on-device call testing pending.
- On-device verification pending: settings-sheet touch UX, filter summary visibility with Android keyboard, search speed with real record volume.
- How to handle existing customer-only records with no matching fault record (create fault record per customer? what fault type?) not yet specified by user.
- Capacitor native Android project not yet generated.