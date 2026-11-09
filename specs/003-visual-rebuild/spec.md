# Feature Specification: Visual Rebuild

**Feature branch** `codex/visual-rebuild-concepts`  
**Baseline** `1f053870895d4ea9d15ebc161f60603d9d6724fd`  
**Status** Gate 1 approved by the owner. Selected concept A, Cozy Chibi Office, with a conversational activity feed. Gate 2 pending. The owner accepted the Antigravity CLI 1.5.3 proof, a verified 1024 × 1024 JPEG generated through `image-generator`. Proof evidence remains in `runs/visual-rebuild/agy-proof.jsonl` and `runs/visual-rebuild/agy-proof/`. Native PNG support is UNKNOWN and is outside acceptance.

Two original 1376 × 768 JPEGs, the Gemini A brief, the Gemini B independent static critique and filtered provenance are recorded under `runs/visual-rebuild/gate-1/`. Both concepts have a recorded `default_api:generate_image` call through the built-in subagent. Session credit overage was disabled. Gemini B recommended B for its clearer room boundaries and hierarchy. The owner selected A and requested that the activity feed read like a conversation between a lead and staff assigning and acknowledging work.

## User scenarios and testing

- **Gate 1.** Using the accepted proof, produce exactly two desktop concepts through the Antigravity CLI built-in image-generator, with one shared visual specification and an independent critique. Preserve original JPEG, PNG or WebP files and record provenance. Each concept includes three project zones, central coordination, shared workers, Gemini review, a coffee area, sofa and gaming nook. Both rails and the composer remain visible. Stop for the owner's explicit choice after review.
- **Gate 2.** After the owner chooses, produce individual layered assets and frame sets. Compare sprite proportions, anchor and atlas consistency before integration. Keep scene navigation and the existing renderer.
- **Gate 3.** Capture the integrated app at 1440×900 and 1920×1080 plus a 30–60 second recording. Review against the selected concept and test readability, pathfinding, distinct motion, layering and provenance. Observation uses no model quota.

## Requirements

### Gate 2 acceptance

- **US1 · Cozy Chibi assets.** Use Concept A for LoRA, Hốc List and Auto. Remove the stray sign by LoRA and show Hốc List once. Keep paths between workstations and amenities clear. Preserve Antigravity originals and per-asset provenance. Verify layered sprites, feet anchors, atlas frames and tiles before integration.
- **US2 · Conversational activity.** Show one thread per task with avatar, sender, recipient, timestamp and project. Distinguish assignment, acknowledgment, progress and result. Real tasks show “Đã nhận” only on a verified acknowledgment event. Queued tasks show “Đã lưu — chưa gửi AI”. Label Demo, Thủ công and CLI by source. Render existing local evidence with zero model calls. Make project, recipient, message and the existing composer action distinguishable.
- **US3 · Verification.** Check the integrated room layout, motion and event semantics with synthetic tasks and desktop screenshots. Preserve OfficeAI navigation, saved tasks and existing tests. Record scoped rollback before handoff.

- **In scope** Two concept directions, character design study where available, palette and production inventory. After approval, art, scene, composer and activity presentation within the existing visual office.
- **Out of scope** IMAO, auth, CLI runner, orchestration, business repos, new rooms and dashboard model calls.
- **Preserve** LoRA, Hốc List, Auto, existing agents, OfficeAI projection, camera and A*, chatbox, roster, activity feed and task state.
- **Image provider** Antigravity CLI built-in image-generator only. Earlier ImageGen outputs are comparison material and cannot satisfy Gate 1.

## Success criteria

- Gate 1 adds this spec and a visual brief. Original images and evidence live under the ignored local run folder. No runtime art changes before approval.
- Gate 2 file scope is the visual-office asset, scene and presentation layer. Validate frame anchors, atlas mapping, clear navigation and event fidelity with focused tests.
- Gate 3 requires independent visual QA, provenance for each asset and passing visual and IMAO regression suites. Stop after the review.
