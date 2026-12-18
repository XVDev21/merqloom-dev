# Acceptance evidence

| Work | Minimum evidence on the submitted revision |
| --- | --- |
| Research or review | Adaptive read-only plan, relevant source and dependency lines, git diff checks, observed facts separate from hypotheses and gaps |
| Documentation | Adaptive docs run, relative links, instruction consistency, read-only command rehearsal and reviewer feedback |
| Interface | Production render at 320, 390, 768, 1280 and 1440 px. Verify keyboard, focus, contrast, System/light/dark, reduced motion, overflow, pending, retry, errors and supported no-JS paths. Attach redacted Playwright evidence |
| Sessions and APIs | Positive and negative authorization, wrong role, shared-device isolation, expiration, logout, revocation, no-write denials, private caching and concurrent retries |
| Commerce or durable workflow | Native quantities and currency, unchanged PHP history, missing USD price denial, stale terms, lost response, interruption at each distinct durable boundary, restart, reconciliation and duplicate counts |
| Schema or infrastructure | Verified disposable targets, fresh setup, upgrade, repeat startup, preserved data, default-off behavior and safe rollback. No retained migration |
| Code change | Smallest failing regression first where applicable, focused green result, relevant lint, strict types, production build and integration suites |

Record actual commands, SHA, environment, pass/fail counts, limitations and reviewer. Mark nonapplicable checks with a reason. Run Foundation and Compose on push and PR. Verify all four results match the final head and review the combined base. New commits invalidate prior head acceptance. Resolve findings before a lead merges using the reviewed SHA as a precondition. Verify remote main, post-merge jobs and the clean owner checkout. A CI pass never substitutes for independent review.
