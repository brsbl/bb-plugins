# Experimental API audit

- `rpcContract.experimental_addRule`: accepts the shared harvest rule fields with
  structured private evidence (`thread`, exact user `quote`, anonymous `summary`)
  and `originThreadId`. Returns `proposalId`, source `threadId`, `verdict`, and
  `reason`. Persists before returning, reuses harvest review and publication, and
  queues approved rules for the protected default branch when auto-merge is
  enabled. Otherwise, direct rule PRs can stack and wait for merge approval.
  CLI: `bb doctrine add --json`.
  Agent tool: `design_doctrine_add` (origin supplied by tool context).
