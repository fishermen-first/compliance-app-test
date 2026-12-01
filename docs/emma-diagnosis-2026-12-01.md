# Emma status filters and Dashboard counts: diagnosis

Verified December 1, 2026, using the workspace date in America/Los_Angeles.

## Scope and evidence

Read-only production investigation and local verification. No application code changes, production writes, invitations, emails, migrations, commits, pushes, or deployments.

Vercel reports production deployment `dpl_GigQy1ReGEyQxndJD3bMQ53oWurR` READY, serving compliance.fishermenfirst.org from main commit `6184940bcc518f1e134f8775ff5ba3c1e6d3f7c5`. This matches local HEAD. Existing uncommitted invitation/settings/style/import-test changes and the private Word document were left untouched.

Browser testing used the existing signed-in vikram.nayani customer Owner session. It was not Emma's session and was not an FF Admin impersonation. Emma's current office_user role and explicit ES mapping were verified directly in the database. Current SELECT policies allow office_user access to workspace compliance records; the Dashboard applies the additional owner-code filtering in application code. No permissions were changed.

## Findings

### 1. Status filtering works on Compliance records

Classification: working feature with a discoverability concern; missing status control on All work.

The production Status menu includes Submitted and In progress. Observed browser totals match read-only database totals:

| Filter | All owners | Assigned to ES |
| --- | ---: | ---: |
| Submitted | 17 | 15 |
| In progress | 19 | 10 |

Additional browser checks:

- Submitted + ES pagination preserves both filters: page 1 shows 1–10 of 15, page 2 shows 11–15 of 15.
- Searching ADEC from page 2 preserves Submitted + ES and resets pagination, returning 4 records.
- Adding vessel Arctic Storm returns 2 records and retains search/status/owner filters.
- Clear filters restores all 381 nonarchived records.
- All work has search and Active/Snoozed/Awaiting schedule/Archived views, but no workflow-status filter.
- Desktop menu visibly displays both requested statuses.
- At a 390 × 844 viewport, page content and the menu extend beyond the right edge. Submitted is still visible and selectable and returns 17 records. This confirms a separate responsive layout issue; it does not establish why Emma missed the filter. Viewport override was reset afterward.

Reference: app/items/page.tsx statusFilterOptions, FilterMenu, filteredItems, itemsHref; components/combined-dashboard.tsx fullQueue controls.

### 2. Dashboard badge changes meaning between pages

Classification: confirmed consistency bug.

Production browser reproduction:

| Surface in current signed-in session | Badge |
| --- | ---: |
| Personal Dashboard | 0 |
| Compliance records | 119 |
| Return to personal Dashboard | 0 |
| Everyone Dashboard | 130 |
| View all work, Everyone | 130 |
| Compliance records after refresh | 119 |

Refresh retains the discrepancy. It is explained by different formulas, not just stale client navigation state.

Dashboard/All work use scoped active attention records plus open tasks. Compliance records uses all accessible due/overdue compliance records, without equivalent owner scope or snooze exclusions, and excludes nonoverdue In progress/Submitted records. Its badge tooltip also changes from "things needing attention" to "compliance items due".

Emma's current counts, calculated from production rows with the actual local/deployed lib/compliance.ts helpers and cross-checked with SQL:

| Measure | Count |
| --- | ---: |
| Personal attention queue | 76 |
| Personal overdue card | 10 |
| Personal due-soon card | 59 |
| Compliance records badge | 119 |
| Everyone attention queue | 130 |
| Open tasks, Emma and workspace | 0 |

Exact reconciliation from Emma's queue to the records badge:

`76 + 50 other-owner due/overdue records + 10 snoozed ES records - 17 nonoverdue ES In progress/Submitted records = 119`.

References: app/page.tsx attentionCount; lib/workspace-work.ts owner/task scope; app/items/page.tsx dueCount; components/app-sidebar.tsx dueLabel. Similar separate badge formulas also exist in Tasks, Calendar, Completed, and Vessels and should be included in the eventual fix.

### 3. Headline and cards are different populations

Classification: intended snooze exclusion plus incomplete explanation in the UI.

Current Emma reconciliation:

`10 overdue + 59 due soon - 10 snoozed + 17 nonoverdue In progress/Submitted = 76 needing attention`.

The 10 snoozed records comprise 6 overdue In progress records and 4 due not-started records. They remain visible in the compliance cards but leave the attention queue. Separately, 17 active In progress/Submitted records enter the queue without appearing in either date-based card.

This means changing the headline to the simple sum of the cards would change the queue definition and mishandle snoozed and active work. The presentation should explain the populations or use summary categories that reconcile explicitly. Overdue tasks are a subset of open tasks and must not be added a second time if task counts become nonzero.

Historical limitation: Emma's screenshot showed 68, 14, 55, and 122. Today's dataset has changed, including 381 records versus the screenshot's 371. The original numbers and exact one-record difference were not reconstructed. Evaluating today's rows with an earlier date is not a historical snapshot. Do not claim that one particular snoozed record explains her original 68 versus 69.

## Recommended next implementation

1. Define the sidebar badge as personal attention count across customer pages, using one shared calculation and explicit labeling. Keep Mine/Everyone scope local to the page or deliberately preserve it consistently; do not allow records-page filters to redefine the badge implicitly.
2. Make the Status control visibly a dropdown and consider adding the same status filtering to All work. Preserve status, owner, search, and pagination semantics.
3. Clarify why snoozed records remain in overdue totals and why In progress/Submitted items can count as attention. Avoid implying that all summary cards sum to the headline.
4. Repair the mobile records layout and constrain dropdown placement to the viewport.
5. Add focused regression checks covering cross-page badges, owner scope, tasks, snooze return dates, status filtering, and mobile menu behavior.

These are recommendations, not implemented changes.

## Verification and remaining limits

- npm run verify:workflow: 15 tests pass in isolated local Postgres, including snooze behavior, timezone boundaries, permissions, and complete pagination retrieval.
- Actual lib/compliance.ts helpers executed against a read-only production field snapshot at fixed date 2026-12-01. Assertions passed for 76 personal attention, 10 overdue, 59 due soon, 119 records badge, 130 everyone attention, and the 10/17 set differences. The snapshot was used in memory and not added to the repository.
- No build/lint/typecheck run because application code was not changed.
- Browser behavior was verified under the existing Owner session; Emma's exact authenticated browser flow was not tested.
- Historic screenshot values remain unverified. Current root cause and current counts are confirmed.
- This diagnostic note is the only new repository file from this investigation and is uncommitted.

Next step: implement the agreed badge definition and filter/layout improvements, then validate them before release.
