# Landing page screenshots

Real screenshots of TCCSched shown on the public landing page (`src/pages/landing`).
Each file is picked up by name; a missing file shows a "Screenshot coming soon" frame.

| File name (any of .webp/.png/.jpg) | Shown as |
|---|---|
| `dashboard-vpaa` | Hero preview and the Dashboards tab (VPAA) |
| `dashboard-dean` | Dashboards tab (Dean) |
| `dashboard-department` | Dashboards tab (Secretary, Program Head and Director share this view) |
| `schedule-management` | Schedule Management tab |
| `conflict-placement` | Conflict Detection tab, "Class placement" view |
| `conflict-detection` | Conflict Detection tab, "Instructor assignment" view |
| `recommendations` | Recommendations tab |
| `reports-department-schedule` | Reports tab, Department Schedule view |
| `reports-teaching-load` | Reports tab, Teaching Load view |
| `reports-room-utilization` | Reports tab, Room Utilization view |

Capture the full application window at 1920px wide (about 1920x940, excluding browser chrome).
Hide transient banners and export at 1600px wide as WebP at roughly quality 85. Use data suitable
for public display. The landing page shows each image at its original proportions. The frame
reserves space for a 1600x815 image by default. Set `ScreenshotView.height` in
`landingContent.ts` when a replacement has a different height.

Provided by the team on 2026-11-17:
- `dashboard-vpaa.webp` (slow-connection banner cut out)
- `dashboard-dean.webp` (resized only)
- `dashboard-department.webp` (Secretary dashboard; the Program Head and Director use the same one; resized only)
- `schedule-management.webp` (resized only)
- `conflict-detection.webp` (Assign Instructors dialog; instructor names blurred for privacy)
- `conflict-placement.webp` (Edit Class Schedule with an invalid placement; resized only)
- `recommendations.webp` (Suggested Alternatives panel; resized only)
- `reports-department-schedule.webp`, `reports-teaching-load.webp`, `reports-room-utilization.webp` (VPAA view, all departments; resized only)
