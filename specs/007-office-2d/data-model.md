# Data model

Each desk projects one required project key: `lora`, `hoc`, `auto`, `izu`. Its signals are Claude's boolean recent-activity flag, running child count and running delegation count. Unavailable optional child status is shown as unavailable. The desk state is running if either running count is positive, recent if only the Claude flag is true, otherwise quiet. No raw activity text is displayed.

The view also keeps the last successful snapshot and report time. Connection is connecting, connected, stale after a failed refresh with cached state, or unavailable after a failed refresh with no cached state. Stale activity uses neutral art and a last-observed text label.
