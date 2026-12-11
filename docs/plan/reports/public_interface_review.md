# TCCSched interface review · 11 December 2026

## Fix order and decisions

| Priority | Surface | Finding and decision | Acceptance check |
| --- | --- | --- | --- |
| High | Demo account selection | The selected identity can truncate on desktop, the role arrow looks like navigation, and environment statistics separate identity from Continue. Selectively redesign this part of the form. Keep the role, department and account filters and the existing session request. | Multiple accounts per role remain reachable. The complete selected identity sits immediately above Continue. Role changes keep keyboard focus. |
| High | Keyboard and reduced motion | The global shadow reset can suppress shadow-based focus rings. Skeletons and loading toasts use continuous motion. Refine shared feedback. | Shared buttons and form controls have a visible keyboard outline. Reduced-motion loading states remain legible and stationary. |
| Medium | Landing and navigation | The primary hero action says Get Started and routes to sign-in when available. The deployed heading uses Playfair Display. Refine the action label, make the scheduling workflow explicit, and unify typography. | A visitor can distinguish staff sign-in, demo entry and the screenshot tour before activating a link. |
| Medium | Landing motion | A single hero combines delayed text, zoom, float and scroll-linked movement. Retain the one-shot reveal observer, tour transitions and keyboard navigation. Remove competing background movement. | Content is readable immediately, transitions settle quickly, and reduced motion presents the final state. |
| Medium | Demo feedback | The empty state shows a loading spinner. Closely related selections have little visible feedback. | Loading, empty, retry and opening states read distinctly. A short reveal confirms the selected account. |
| Low | Dashboard, tables, forms and dialogs | Retain role-specific task ordering, sortable table headers, horizontal scrolling, searchable selects and dialog focus restoration. Reuse the shared interaction styles. | Regression-check shared controls and representative role dashboards. |

## Design and implementation plan

1. Use primary maroon `#5A1220`, amber `#F5A623`, warm paper surfaces, DM Sans interface text and Playfair Display headings. Reserve amber for accents on dark backgrounds or with dark labels.
2. Group demo identity, feedback and submission in reading order. Keep native select popups for mobile keyboard and touch behavior. Demo entry uses a session action and has no clipboard, tooltip or modal workflow.
3. Give the landing page a specific headline and explicit destinations. Keep its academic screenshots, feature groups and campus imagery.
4. Use CSS with 160 ms control feedback, 240 ms selection transitions and 320 ms coordinated reveals. Animate opacity and small transforms. Keep the existing carousel, modal focus management and toast lifecycle.
5. Check mobile, tablet and desktop layouts, reduced motion, long identities, role switching, retry and successful routing. Keep deployment and data changes outside this frontend pass.

## Results from the initial review

The two-column demo layout described and measured below was subsequently reverted at the owner's request. Demo Access uses the original centered card, with the environment snapshot above Continue, and the restored system typography.

All six review items above were addressed in the frontend. The desktop demo places the introduction beside the picker. Mobile and tablet retain a single reading column. The selected role now has a check mark and a border. The account summary wraps and announces identity changes. Continue precedes the environment snapshot. The shared searchable select returns focus to its trigger on Escape and selection.

In Chrome with an 850 px viewport height, the default Secretary action moved into view at all three widths. Measurements compare the live demo with the revised local frontend using the same public demo directory. Values are pixels from the top of the page to the top of Continue.

| Viewport width | Live before | Revised local |
| --- | ---: | ---: |
| 360 px | 906 | 700 |
| 768 px | 882 | 708 |
| 1440 px | 882 | 485 |

The live demo opened the Secretary dashboard. Local browser checks covered product-tour keyboard navigation, directory retry, multiple accounts and departments for Secretary, Program Head and Dean, and reduced motion. The public pages fit all three tested widths. The focused automated checks covered demo session routing, modal focus, table behavior, toast lifecycle, and representative role dashboards. The production build passed. Repository-wide lint reported 19 warnings and zero errors. Changed code passed targeted lint.

### Release verification

The updated production bundle is in the frontend repository. Safari, Firefox, physical touch devices and screen-reader announcements still need hands-on verification. Dashboard coverage includes the live Secretary entry point and automated role tests. A complete visual walkthrough of every authenticated workflow remains open.
