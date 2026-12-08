# Example: Alex Hormozi, public Meta ads

A built-in example batch, read-only, shown beside the Northwind Coaching demo brand (see `demo/`).

- 250 ads (171 video, 79 image) that were running on 8 Dec 2026, collected from his public Meta Ad Library page.
- Labelled by Jev (jev-1.14.0) on the seven dimensions: 1,750 labels. No briefs were written for it.
- `storage/` holds the frames Jev saw (763), taken at the saved sampled times and resized to 480 px on the long side.
  No creative files or Meta CDN links are kept.

Every number, label, date, copy and transcript is as collected. Shown as an example only; not an endorsement or affiliation.
`npm run demo:generate` rewrites `demo/` only and never touches this folder.
