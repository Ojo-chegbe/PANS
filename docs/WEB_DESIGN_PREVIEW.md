# Web Design from Scratch

## Review on this computer

For everyday testing run the compiled preview in the PANS directory. Build first if the code changed or there is no build yet.

```powershell
# Only after code changes or for a first build
$env:PANS_LOCAL_PREVIEW = "1"
.\node_modules\node\bin\node.exe node_modules/next/dist/bin/next build --webpack
# Start the compiled server
.\node_modules\node\bin\node.exe scripts/preview.mjs
```

Open [the private preview](http://localhost:3000/learn/web-design?review=1). Sign in as an administrator, manager or invited reviewer. An active preview invitation is limited to its course and authorised videos. Next lesson and the sidebar keep the preview active. Lesson completion, playback positions, submitted quiz answers, scores and project checklists are saved to the signed-in account. Preview activity is tracked separately. Unsubmitted quiz drafts stay on this device. To bring across a previous ten-answer submission, reopen the assessment in its original browser and choose the import and regrade option. Earlier attempts that were never saved cannot be reconstructed. Students can review their results under [My courses](http://localhost:3000/account/courses).

Administrators and managers can open the [dashboard](http://localhost:3000/admin), choose Students or Private previews, search for a learner and select their name for individual attempts. Weekly scores show the best result. An empty score means no attempt.

The ordinary course page still lists only approved, published lessons. The preview uses the real database and private R2 bucket. Changes made in the CMS affect that database.

- Check the first lesson's video, English captions and toolkit download.
- Seek in a long Week 3 lesson and verify playback resumes.
- Check both wireframing lessons, the Week 5 test log, the Week 6 adapted prompt and the Week 8 submission brief.
- Open the same URL signed out and verify that no drafts are listed.

## Assessments

The course outline includes an assessment after each complete week. Test the last video of each week, answer all ten questions, check the explanations and retry. Each week includes a project checklist. The Week 8 project is submitted separately as described in the final brief. The course guide is in src/lib/web-design.ts and self-check questions are in src/lib/web-design-checks.ts. Review the lesson counts and durations there if the recordings change.

## Repeating the original import

Only use this for the same 40-lesson edition, with the original local directory, configured .env.local and sales closed. Do not reuse staged files for a replacement edition. These commands write to the configured cloud storage and CMS. Keep .data private. Run one importer at a time.

```powershell
$course = "$HOME/Downloads/My course/Web Design from Scratch - Ojochegbe Edition"
.\scripts\prepare-web-design.ps1 -CourseRoot $course
.\node_modules\node\bin\node.exe scripts/stage-web-design.mjs $course
.\node_modules\node\bin\node.exe node_modules/tsx/dist/cli.mjs scripts/import-web-design.ts
.\node_modules\node\bin\node.exe node_modules/tsx/dist/cli.mjs scripts/web-design-practice.ts $course
```

The uploader checks existing objects and stages per-video metadata after both MP4 and VTT are verified. The importer creates private files and draft lessons. The last script adds practice, setup and submission notes only to empty draft bodies. Expect 40 lessons, 15 distinct resources and 10 lessons with notes. If any step reports a conflict, inspect the existing record before continuing. No script publishes lessons or opens sales.
