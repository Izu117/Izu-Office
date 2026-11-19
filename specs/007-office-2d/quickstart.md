# Run the 2D office

From the repository root, use `.\visual-office\Start-VisualOffice.ps1` and open [Văn phòng 2D](http://127.0.0.1:4173/). Existing scene bookmarks open the same viewer. The opt-in print-studio view is [/?scene=studio](http://127.0.0.1:4173/?scene=studio); it shows each room's latest handoff when the watcher reports one. Read each room's state under the map, or select the room for details. Restart the launcher session when the staged copy needs to pick up source changes.

For live acceptance, open one already-authorized session in a watched project while the 2D window is visible. Record the project, time of activity and time of the desk change. Confirm an unrelated desk did not acquire that signal. Do not equate an HTTP 200 or a fixture run with a real session transition. Stop and restore the local source only in a test lab when checking stale behavior.

Handoff-line acceptance (pending): during an already-approved real Hốc List CLI delegation, open the Studio route, select Hốc List and compare `projects.hoc.lastDelegation` in `/__izu/watch` with the line. Record poll time, CLI, launch time and exact status, then repeat at completion and match the launch time and CLI across both. Select LoRA: it must never display Hốc List's handoff (its own is fine). Use no synthetic delegation or extra model call.
