# PANS performance review

The compiled preview runs on localhost only. These measurements used the configured remote database and private media bucket. No public deployment or account changes were part of this review.

## What changed

- The lesson page now loads a short course record, reuses the active permissions for that request, skips preview progress and avoids unnecessary product lookups. The file and lesson policies still run. A permission-checked video can start with a signed playback link. The player keeps the protected app URL for renewal.
- Public homepage and default catalogue results have a 30-second revalidation interval. CMS edits invalidate the shared tag. Public settings revalidate after 60 seconds or an admin edit. Filtered results, drafts, basket contents, personal progress, user sessions and private media links are outside those shared caches.
- The store detail page reuses its lesson list for the availability check. The account and basket queries fetch less data. The basket no longer rechecks the session at each hydration state change. The site uses the existing PANS mark as a static browser icon.
- The site session lookup runs Payload's configured authentication strategies without generating an unused admin permissions matrix. Neon connections stay available for 90 seconds of idle time instead of 10. The five-connection pool limit remains unchanged.
- The compiled preview eliminates development-time route compilation. Restart with the instructions in [Web Design preview](WEB_DESIGN_PREVIEW.md).

## Timings and limitations

Three ordered lesson data reads for the existing preview account used the actual page query code and Payload policies with a preloaded user. Before the change they took 10.64, 11.56 and 10.97 seconds, with 31 pool acquisitions each. The final run took 3.17, 3.07 and 3.89 seconds, with nine acquisitions each. The first and second lessons tested were 1.1 and 8.1. These times exclude login, browser rendering and media transfer. A separate 32-byte playback range request returned HTTP 206 and the MP4 header in 0.96 seconds.

| Warm signed-out HTTP request | Original dev server | Compiled preview |
| --- | ---: | ---: |
| Home | 3.27 s | 0.025 s |
| Store | 2.01 s | 0.015 s |
| Web Design store detail | 3.64 s | 1.93 s |
| Lesson access page | 3.30 s | 0.63 s |

These are individual observations including the change of server mode. The first lesson page request after restarting the compiled server took 7.56 seconds. A fresh headless Chrome profile on port 3000 reached the store in 410 ms, Web Design detail in 2155 ms, returned to the store in 90 ms and home in 380 ms. Navigation was measured from clicking through the URL change and a visible heading. No browser exception or HTTP 5xx was observed there. Guest access revealed no draft lessons. This was a local functional test, not a load test or a hosted latency prediction.

## Follow-up checks

After code updates, rebuild and restart the preview. Test as a signed-in reviewer and as a guest in separate profiles. Check first and repeat visits separately. If long stalls return, record the route, time, login state and whether the player, page or both were waiting. Avoid logging cookies, signed URLs and private response bodies. The production build succeeded with an unspecified compilation warning. The test suite run covered 36 focused tests, excluding live checkout and mutation-heavy integration tests.

## Second pre-release review

This pass used the compiled build, Chrome, and the configured remote database. The original desktop product view took 5.44 s to paint its largest visible element on the first sample, with 1.62 s on repeat. Two mobile-width observations took about 1.18 s. The store listing itself was fast. The public Web Design sales card now uses a 30-second shared cache with CMS invalidation on product, lesson and course changes. When sales are closed the card skips the lesson lookup. Student access is checked on every request and never stored in this cache. The loading view reserves viewport space so the footer stays below the fold.

The SQL trace revealed repeated entitlement lookups when Payload copied the request for policy checks. A per-operation scope now allows these copies to reuse the lookup for the same owner. Direct lesson links load the authorised lesson and outline concurrently. The page uses the result only if the course and selected outline row match. The progress check avoids loading populated records or a total count.

With a preloaded reviewer, the same five ordered lesson data reads used 7 database pool acquisitions apiece, down from 10. Direct lesson reads took 2.55, 1.11 and 1.14 s after the changes versus 2.82, 2.93 and 2.67 s before. The default lesson took 3.43 s first and 1.45 s on return, previously 4.39 and 2.62 s. A 32-byte video request returned 206 in 0.69 s. These figures exclude browser rendering and login. The report took 2.78 s for an empty student roster and 0.84 s for one reviewer, with negligible change. These samples cannot predict performance for a full class.

The first post-build desktop visit to the detail page painted at 7.94 s in one run. The start conditions differed from the baseline, so this is a cold-start risk, not evidence of a cold-start improvement. The local preview now warms four anonymous pages once on startup. Hosted startup costs remain unmeasured. No student credentials or private files are used for warm-up. Repeat mobile-width detail paints took 120–184 ms and measured layout shift fell from 0.297 to 0.000. A guest basket request previously returned 401 on every route change. Navigation now skips it, while focus, visibility, signed-in changes and checkout retain their checks.

For replication, start the compiled preview, wait for the public warm-up log, then run `node scripts/check-navigation.mjs`. It uses Chrome or Playwright Chromium with an empty profile. Mobile simulation uses a 390 px viewport, 4× CPU throttling and 90 ms network latency. This measures navigation to a visible heading, not full media playback. Set CHROME_PATH if needed. The test also checks HTTP statuses and looks for private playback signatures in guest responses.

| Final warmed local sample | First click | Second click |
| --- | ---: | ---: |
| Desktop to course | 144 ms | 76 ms |
| Desktop to store | 130 ms | 76 ms |
| Throttled mobile to course | 1,286 ms | 368 ms |
| Throttled mobile to store | 537 ms | 462 ms |

Both browser profiles made zero guest basket requests. Full HTTP body times were 173 ms for home, 50 ms for store, 79 ms for course detail, 569 ms for the guest lesson gate, and 36 ms for resources. The staff endpoint denied guest access (403). Production compilation, type checking, 38 unit tests and an isolated progress and assessment integration test passed. No real checkout, payment, mass enrolment or production traffic test was performed.

Before public release, repeat the first-load check on the intended hosting platform. Check sign-in, lesson switching, progress confirmation and report rendering with a representative class size. Current report reads include all students and progress records before browser pagination, so the small-roster result should not be extrapolated to a large course.

## Ten simultaneous students

Run the production build first. With local PostgreSQL running and LOCAL_DATABASE_URL set to a loopback database on 127.0.0.1, run `node node_modules/tsx/dist/cli.mjs scripts/load-ten.mts` from the repository root. Requires an unused loopback port 3148 and a local role that can create and drop a temporary database. Use a build configured for http://localhost:3000. The runner creates a random session secret, a fresh test database, ten synthetic learners and one staff account. It launches a dedicated compiled server, then stops it and removes the generated test database. No real accounts are used.

Each wave starts ten requests together. The admin checks run separately. Timings include full HTTP response bodies, without browser rendering, remote database latency, payment or video transfer. The 40 published lessons are synthetic and have no media. The test verifies concurrent HTTP traffic and data integrity, not capacity for ten simultaneous 4K streams or a long-running class.

An initial 132-request baseline used the local default connection pool. The two post-change runs used five connections to match the configured Neon ceiling, so comparisons with the baseline do not isolate the impact of individual changes. The completion handler now checks the session without computing admin permissions, reuses request-scoped entitlements, and updates the internal PostgreSQL rate counter atomically. The default lesson can load alongside the outline. Reports and assessment checks request fewer fields. Captions reuse the storage client while still checking file access on every request.

| Slowest response in each wave, ms | Baseline | Run 1 | Run 2 |
| --- | ---: | ---: | ---: |
| Initial server request, admin login | 2571 | 2019 | 2688 |
| Student login | 3050 | 2110 | 2015 |
| First lesson after login | 1797 | 1977 | 1412 |
| Next lesson | 674 | 901 | 644 |
| Save playback position | 436 | 406 | 309 |
| Complete lesson | 945 | 650 | 543 |
| Open assessment | 499 | 602 | 531 |
| Submit quiz | 323 | 689 | 318 |
| Retake quiz | 402 | 351 | 265 |
| Admin report, one request | 37 | 40 | 36 |

Both final runs passed 172 HTTP checks each, including 20 expected access denials per run. The admin report and stored states matched the expected ten distinct learners, ten completions, ten saved playback positions, ten checklist entries and twenty quiz attempts in each run. Retried submissions and repeated completion requests created no extra records. A separate ten-way check of a three-request rate bucket admitted three and rejected seven. The production build, 38 unit tests and isolated account integration test passed.

First lesson responses exceeded the 1.5 s target in one of the two runs. Before enabling enrolment, verify startup and actual authenticated video playback on a private hosted deployment, including the connection to Neon and private object storage. A cold public product page and first authenticated lesson are different measurements.
