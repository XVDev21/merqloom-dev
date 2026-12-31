# ADR-009 · Standard decisions for the open owner items · 31 December 2026

Status: decided by Opus (project lead) at Xyrel's direction: "on the decisions, kindly look it up on internet and decide that standard". Each item follows common practice and the project's principles. Any provider account, DNS, Auth0 tenant or payment setup is still done by Xyrel or with his approval, in the approved environment, so no secret, cost or provider change happens through this record.

## Dependencies
1. **Docker TLS documentation PR:** proceed. Docs only.
2. **Dependency notices documentation PR:** proceed. Docs only.
3. **tar alerts:** a controlled override trial.
   - Facts: 25 open Dependabot alerts on 31 Dec, mostly `tar` (high). The lockfile resolves `tar@7.5.24`, pulled only by `@mapbox/node-pre-gyp@2.0.3`, which unpacks prebuilt native binaries at install time. The patched releases are in the 8.x line (8.1.4 clears every open tar alert).
   - Standard: add `"tar@<8.1.4": "8.1.4"` to `pnpm.overrides` on its own branch. Accept only if all of these pass: frozen install, the native modules install, both builds, the offline set, and Foundation and Compose. If node-pre-gyp breaks on tar 8, keep 7.5.24, record the exposure (install-time only, trusted registry archives), and recheck monthly.
   - In the same PR: the patched `minimatch` (11.0.25) and `cron-parser` (5.10.1+) overrides, if the alerts still apply.
4. **Dependency tracking table:** expand it. Each override gets a row: package, range, advisory IDs, the reason, the date added, and the condition for removing it.
5. **Review cadence** (GitHub's guidance: group routine updates and slow them down, keep security fast):
   - Version updates: weekly, grouped by Dependabot (already configured). GitHub Actions monthly.
   - Security updates: immediately, outside the schedule.
   - Fix-by targets from disclosure: critical 7 days, high 14 days, medium 30 days, low at the next monthly review. An alert with no fix gets a recorded mitigation.
   - A weekly review: open alerts, overrides due for removal, and the tracking table.

## Design
6. **Shared card and table patterns** (DESIGN_SYSTEM.md inventory proposals): adopted as the standard for new pages. Existing pages adopt them only where nothing visible changes. Any visible difference still needs Xyrel's screenshot approval (design lock).

## Review and identity
7. **PREVIEW-BINDING reviewer:** Opus reviews, because Q wrote the branch (feat/preview-binding-q 913c189). U gives a second read of the Auth0 and session parts. The rollout onto the owner's preview database stays owner-run, as planned, with a backup first.
8. **Sign-in providers (O2):**
   - The current Auth0 email login stays. Add **Google** first, then **Facebook**. Shopee PH offers Facebook and Google; Google leads social logins globally; Facebook is widespread on PH sites.
   - Apple only if a native iOS app ships.
   - Rules: identity is the Auth0 subject. Accounts are never linked automatically by matching email (no email-based ownership). A social sign-in for an email that already has an account goes through explicit, verified account linking or stays separate.
   - Setup in the Auth0 tenant is Xyrel's.
9. **Transactional email (O3, mail part):**
   - **Resend** for the pilot. It was already under evaluation; its free tier covers pilot volume; it has good developer tooling.
   - SPF, DKIM and DMARC on a dedicated sending subdomain. Templates are plain text first. Only controlled recipients until release.
   - Revisit with **Postmark** if inbox placement checks fail. Independent tests rank it highest for transactional deliverability, at a higher entry price. Amazon SES is the cost floor, but it needs reputation work we don't need at pilot scale.
   - Account, domain and DNS are Xyrel's.
10. **Payment (O3, payment part):** unchanged from ADR-008: evaluate HitPay for PH methods with USD as the default. This record makes no new decision.

## Sources
- GitHub Blog, "Tame Dependabot: group your updates, slow the cadence, keep security fast"; GitHub Docs, optimizing Dependabot PR creation.
- GitLab and OSV advisories for npm `tar` (CVE-2026-23745, CVE-2026-26960, CVE-2026-53655).
- Shopee PH Help Center (log-in options); wmtips and aguko PH social-login usage; Okta and Auth0 social login report.
- Mailtrap, Courier and DEV Community 2026 comparisons of transactional email providers.
