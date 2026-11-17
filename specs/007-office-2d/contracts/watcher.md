# Existing watcher contract

The pilot reads same-origin `GET /__izu/watch` from the daily local launcher. All four project keys, each with `claude.active` and a delegations array, are required. An agents array is optional. `observedAt` is used when valid; otherwise the client records receipt time. Other fields and unknown project keys are ignored.

HTTP errors, malformed snapshots and timeouts mark the view as stale or unavailable. The view issues no writes, reads no transcripts itself, and uses no event replay. The watcher contract and its loopback guard stay intact.
