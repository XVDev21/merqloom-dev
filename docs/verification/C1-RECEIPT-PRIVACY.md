# C1-P1-S · Private receipt session exclusion

Base `8e55079f4e8ffe4835873f4850d9e72274a4db9e`. Scope covers the storefront browser session and leaves Medusa order state authoritative.

The base reader exempted completing sessions from account expiry, and logout exempted completing sessions from disconnection. A late writer could also save a previously read session. The candidate stores a separate Redis exclusion marker on logout, expiry and buyer replacement. The read boundary withholds detached data. Late writes keep private recovery state but cannot remove or outlive the exclusion marker. The marker and session use the same retention period, refreshed together in the save script. New linked sessions carry a hashed sign-in reference so revocation also covers a token rotated during logout.

An uninterrupted authorized session retains existing completion and replay. A detached pending order stays fenced on the server. This slice does not add reattachment or automatic reconciliation. Never-signed-in guest recovery keeps its existing browser token. No native order, payment or cart is deleted. Later buyers start with a fresh session. No new cookie scope, provider setting, or payment route is introduced.

## Verification

Run `node --test scripts/c1-receipt-privacy.test.mjs` with the project's Node distribution that supports its TypeScript stripping API. The lightweight proof loads the actual storefront session and logout functions with an in-memory Redis boundary. A base run reproduced exposure of the linked pending cart at expiry. On the candidate, the regression verifies that expiry and logout withhold a late receipt while its data remains on the server and an unrelated guest can still recover. It models an already-running writer by saving the earlier snapshot after exclusion. The injected Redis boundary models the save and marker contract. Its proof is independent of the production browser journey.

The reserved browser suite and combined verification use Sonnet's separate unpublished synthetic stack. Hosted Foundation and Compose verify the existing integration paths. Rollback by withholding the change before integration or reverting through review. Keep detached keys and authoritative records in place for reconciliation before rolling back an active version. Never clear them as a recovery shortcut.

## Cart-first expiry correction

The first browser candidate hid the order but could lose the expiry view when Cart detached the session before Account. An intact SDK cookie could still display the previous buyer's email. A stale detached cookie also prevented adding a fresh guest cart. The corrected expiry marker retains the one-time account notice separately from all order data. Account revokes the matching sign-in even after the notice is consumed. A different buyer's sign-in is left alone. A fresh guest cart may replace a detached token and carry the private notice reference until the account view consumes it. The old cart and receipt stay behind the exclusion marker.

The cart-first regression failed on the first candidate and passes with the correction. A separate fixture covers a fresh guest cart before the notice is read, buyer B isolation, and subsequent replay of A's SDK session. The storefront typecheck passed in the unpublished verification image. Combined synthetic browser retest remains an independent acceptance gate.
