# Data model

- Asset provenance maps the immutable original and hash to each derivative, intended role, frame manifest, source session and processing notes. Usage or backend model can be UNKNOWN.
- A presentation-only task thread uses the existing task ID and project. Rows carry existing actor, recipient, timestamp, source and event kind when known. Sort chronologically within the thread and keep demo separated. No persisted schema changes.
