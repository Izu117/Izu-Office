# Codex handoff · Visual Rebuild 003

## VERIFIED checkout and scope

Main repository location is G:/AI-Workstation/Izu Office. Builder works in C:/Users/admin/.codex/worktrees/living-office-motion/Izu Office on codex/visual-rebuild-concepts at 1f053870895d4ea9d15ebc161f60603d9d6724fd. At this checkpoint git status -sb shows only untracked specs/003-visual-rebuild/. Tracked git diff is empty. git remote and git remote -v returned no entries in the Builder checkout. No remote credentials are recorded. Recheck these values before editing; preserve untracked documents.

Read .specify/memory/constitution.md, docs/PRODUCT-SCOPE.md, this directory's spec.md, plan.md, tasks.md, visual-brief.md, research.md, data-model.md and contracts/activity-feed.md before continuing. Set SPECIFY_FEATURE_DIRECTORY=specs/003-visual-rebuild only in the current shell when invoking Spec Kit scripts.

OWNER chose A, Cozy Chibi Office. Only Antigravity image-generator is approved for image generation. Local format conversion and atlas processing are permitted with originals retained. Exactly three rooms LoRA, Hốc List, Auto. Shared DeepSeek-01/02 pool. Preserve IMAO, runner and business repositories.

## VERIFIED artifacts outside Git

All paths below are relative to the Builder root unless marked otherwise. runs/ is ignored and its contents will not be recovered by cloning Git. Copy this run evidence separately if handing off to a different machine.

- runs/visual-rebuild/agy-proof.jsonl and agy-proof/agy_proof_1794080094499.jpg contain the accepted 1024×1024 JPEG capability proof.
- runs/visual-rebuild/director/reference.png is the owner reference. frame-5.png, frame-15.png and frame-28.png are historical frames. director/living-office.mp4 matches G:/AI-Workstation/Izu Office/runs/living-office/living-office.mp4 by SHA256.
- runs/visual-rebuild/gate-1/ contains both original JPEG concepts, provenance.json with hashes, generation-routing.filtered.jsonl, review-routing.filtered.json, gemini-a-art-brief.md and gemini-b-review.md.
- Selected original is izu_office_concept_a_cozy_chibi_1794080639099.jpg, JPEG 1376×768, SHA256 666B1F6D3AA55CCD774AE1F4A5037275E8423399D9EC982BF07D4CCEA0FF6FA8. The B original remains comparison evidence. No format-converted concept exists.
- runs/visual-rebuild/gate-2/pilot.md contains the owner-approved exact pilot prompt, outputs and acceptance. pilot-prompt.txt is the submitted prompt. pilot-input/ contains only reference copies. pilot.raw.jsonl and pilot.stderr hold the invocation log. Consult pilot-result.md and provenance.json for the outcome once finalized.
- runs/visual-rebuild/gate-2/baseline-living-office-5s.png is the unchanged historical 1440×900 frame. SHA256 913DC072C03CA7F2BC08C783080877D9E191A0A72AC9F80B3A46ADF2A06631A3.
- runs/visual-rebuild/gate-2/event-inventory.md records producer evidence.

## VERIFIED event semantics

There is no explicit verified real-task receipt in the inspected queue, UI, runner producer and fixture. Task creation, manual updates, handoff confirmation, session observation and CLI activity retain distinct meanings. A queued task reads “Đã lưu — chưa gửi AI”. A thread has task ID, avatar, sender/recipient, time and room, with neutral unknowns where data is missing. Demo, Thủ công and CLI are visible sources. Existing event rendering uses 0 model quota. Do not invent replies or infer receipt from session or process state.

## Task path and approval scope

T001 inventory and bounded pilot proposal → T003 approved single Claude generation and technical verification/review → T004 separately approved remaining asset production → T005 OfficeAI integration → T006/T007 task thread and composer → T008 regression and visual checks → T009 rollback evidence and handoff. T002 event inventory precedes T006. The scene and feed slices are independently implementable after their prerequisites.

T001 and T002 are checked complete. T003 is FAIL and unchecked. Parent session 4e837c77-472c-4391-999d-791c4a7bedcc invoked image-generator subagent de97a6cd-7661-4e9b-8fcd-ba687e131572. That subagent called generate_image twice despite the single-call/no-retry instruction. Both JPEG originals and hashes are preserved in gate-2/provenance.json and the filtered trace. The first sheet also changes facing within walk_down and includes an external keyboard. No alpha atlas derivative was produced. OWNER approved precisely one image call with credit overage disabled. Routine local inspection and documentation need no new approval. T004–T009 remain open. Do not replay the pilot command without addressing automatic refinement and the approved budget.

## VERIFIED commands and REPORTED test evidence

From Builder root:
- node --test visual-office/tests/layout.test.mjs visual-office/tests/walk-motion.test.mjs visual-office/tests/idle-behavior.test.mjs passed 13 tests during T001. This is the scoped baseline evidence, not a complete regression claim.
- visual-office/Start-VisualOffice.ps1 stages app source under runs/phase3a-lab/app and runs Vite on 127.0.0.1:4173. -Install runs npm ci with scripts disabled and requires applicable installation authorization.
- npm.cmd --prefix runs/phase3a-lab/app test and npm.cmd --prefix runs/phase3a-lab/app run build are the documented staged validation commands.
- python -B -m unittest discover -s tests is the documented IMAO regression command.
- Package scripts also support npm.cmd --prefix visual-office test/run build when dependencies are available in that app.
- Builder has no runs/phase3a-lab/app/node_modules/.bin/vite.cmd. Main repo DOES have it in its staging lab. Earlier “missing Vite” applies only to the checked app/worktree dependency paths. Fresh browser capture was not performed in the inventory checkpoint.

Build and full regression are not claimed from this checkpoint. Source was inspected for commands; launch/build are not executed here.

## REPORTED runner status and UNKNOWN boundaries

Phase 4A tasks in specs/001-approved-codex-background-runner/tasks.md still leave T007/T008 open. Chat history reported a real smoke failure; use stored evidence to investigate only under a separate runner contract. Startup and the Hốc List real pilot are not accepted by this visual checkpoint. No new runner startup, AI task run or real-project access is authorized here.

## Rollback and next checkpoint

Current changes are feature documents and ignored artifacts only. Preserve Gate 1 originals and task history. For later integration list exact changed asset references, derivatives and presentation files before restoring only that slice. Never reset the checkout or remove localStorage.

Next read pilot-result.md, validate provenance and determine whether T003 meets all criteria. On failure, show the original and specific failed criteria to OWNER before proposing a bounded next attempt. On success, obtain the pilot review required by pilot.md before the remaining asset batch. Provider backend model remains UNKNOWN unless actual tool logs expose it.

## Local evidence review checkpoint · 2026-11-09

See runs/visual-rebuild/gate-2/local-evidence-review.md and both-frame-measurements.json. Two distinct tool executions are verified by separate step/result pairs, differing prompts and files; the second uses the first image as input. Exported entries lack call IDs. Generic PreToolUse deny/force_ask is documented locally, but inheritance and enforcement inside image-generator remain UNKNOWN. A revised prompt alone does not enforce a generation budget. OWNER must decide the internal-call budget/enforcement requirement before a new run.

Both JPEGs have a usable geometric 8×4 grid but inconsistent walk_down direction. The first has a keyboard prop, removed in the second. Alpha extraction, anatomical feet registration and animation playback remain unverified. Neither sheet is production accepted. No derivative or image generation was performed by the review checkpoint.

## Playback evidence checkpoint · 2026-11-09

T003 remains FAIL. Local review-only crops and RGBA derivatives, 16 four-frame GIFs and HTML are in runs/visual-rebuild/gate-2/playback/. Open index.html for all sequences; build-preview.py reproduces them using existing Pillow. measurements.json records RGB/no-alpha originals, 172×192 cell geometry and approximate shoe bounds. playback-review.md explains evidence and limits. next-pilot-proposal.md gives the exact proposed prompt, outputs and unresolved internal-call budget decision. These files are outside Git and must accompany this manifest when moving workstations. They are not production-approved atlas assets. Parent-call count can be controlled; a hard internal image-call cap remains UNKNOWN.

## Separate Concept A hotfix · 2026-11-09

New owner-requested A checkpoint is at runs/visual-gate1/concept-a-hotfix-20261109-011021 with original JPEG, prompt, preflight, provenance, events, stderr, filtered trace and checkpoint.md. Parent session 0a6da620-90aa-4307-aeaf-8c4eb1d0dbe0, subagent 4eab8723-baab-40e5-b2e4-3d0478cec662, one observed generation. Post-generation Get-Item was denied in headless mode. The image itself was decoded and visually inspected. Image backend UNKNOWN. Only A ran; B and Gemini B review remain outside this hotfix. Historical Gate 1 selection and T003 FAIL are preserved. See checkpoint.md before proposing follow-up.

## Concept B hotfix and independent review · 2026-11-09

The B original, verified SHA256, invocation, usage and filtered generation trace are in runs/visual-gate1/concept-b-hotfix-20261109-063149. CLI 1.5.3 used one outer invocation. Transcript shows one image-generator and one generate_image call. JPEG 1376×768. Image backend and hard internal limit remain UNKNOWN. B has recognizable areas but lacks room signage. Its framing is scene-only. The A hotfix artifact and its post-generation command denial remain recorded separately above.

The separate Gemini B session read both original concept copies and the owner reference. See review/gemini-b-review.md and review/review-routing.filtered.json in the B folder. Gemini B recommends B for visual hierarchy and clearer paths. The review uses manual static Impeccable criteria. Grid precision and live UI behavior remain unverified. Both images are references. Hotfix comparison is WAITING FOR OWNER ART APPROVAL. The historical Concept A selection and T003 FAIL remain recorded.
