# Data model

Each desk projects one required project key: `lora`, `hoc`, `auto`. The unassigned workshop has no key. The watcher's `izu` key is not projected. Its signals are Claude's boolean recent-activity flag, running child count and running delegation count. Unavailable optional child status is shown as unavailable. The desk state is running if either running count is positive, recent if only the Claude flag is true, otherwise quiet. No raw activity text is displayed.

The view also keeps the last successful snapshot and report time. Connection is connecting, connected, stale after a failed refresh with cached state, or unavailable after a failed refresh with no cached state. Stale activity uses neutral art and a last-observed text label.

A desk may also carry an optional `lastDelegation` (`cli`, `mode`, `launchedAt`, `live`, `outcome`), validated by `handoff()` in `office-snapshot.ts`; a malformed value is dropped without invalidating the snapshot. Its meaning is defined in [contracts/watcher.md](contracts/watcher.md#lastdelegation-prs-52-and-53) and it never changes the desk state.
