# 02 — Up to 10 sailings, with a stepper

**What to build:** Members can plan routes of up to 10 sailings. They set the number with a number box that has a − button on its left and a + button on its right, and they can also type it. See the spec, `.scratch/route-calculation-modes/spec.md`.

**Blocked by:** 01 — Calculation mode replaces the stock checkbox

**Status:** done

- [x] **API:**
  - `legs` on `GET /routes` allows 1–10, with the default still 1. `legs=11` is a 400.
  - The contract and the generated code are updated.
- [x] **Fake backend:** `/routes` takes `legs` up to 10 and refuses 11.
- [x] **Stepper:** "Sailings, at most" is a new reusable number stepper field: a numeric input between − and + buttons.
  - The range is 1–10.
  - The buttons step by 1, are disabled at 1 and 10, and are named "Fewer sailings" and "More sailings".
- [x] **Typing into the stepper:**
  - The input takes digits only and brings up the numeric keypad on phones.
  - ↑ and ↓ step the value.
  - While typing, any digits are allowed.
  - On blur and on submit, the value is clamped to 1–10, and an empty value becomes the tab's default.
  - The field never shows an error.
- [x] **Defaults:** they stay at 2 for "Best routes" and 1 for "Next move". A link's `legs` outside 1–10 falls back to the tab's default.
- [x] **Layout:** the stepper keeps its natural width in the form's flex row.
- [x] **Server tests:**
  - `legs=10` is accepted and `legs=11` is a 400.
  - The speed test over every city and good runs at **10 legs** in all three modes, with a time limit of **1 s** per request.
  - It still checks that 50 routes come back, ranked by net gain, with 2–11 stops.
- [x] **Frontend tests at the `/routes` page seam:**
  - − and + change the sailings sent, and are disabled at the limits.
  - Typed values are clamped on blur and on submit, and an empty value returns to the default.
  - The arrow keys step the value.
  - A link with `legs=10` reproduces its question.
- [x] **Fake backend tests:** `legs` up to 10, and 11 refused.
- [x] **READMEs:** the server and frontend READMEs say 10 sailings.

## Comments

**Done** in the commit "feat: up to 10 sailings, set with a stepper", review fixes included, on `main`. Server tests, typecheck, style-token check and 425 frontend tests pass.

- At 10 legs the speed test's slowest request took about 85 ms (8 goods on board), far under its 1 s limit, in all three modes.
- The stepper is `StepperField` in `Field.tsx`. The analyzer keeps `legs` as typed text, like the capacity; `legsOf()` settles it on submit, with the same `settleWhole()` (`src/lib/whole.ts`) the stepper uses on blur.
- − and + step from the settled value: a typed 25 then − gives 9. When a button disables itself at a limit, the focus moves to the number.
- `aria-valuenow` is left out while the text isn't a settled number (e.g. "15" while typing).
- Left as before: a link's `legs` is read with `Number()`, so `legs=1e1` reads as 10.
