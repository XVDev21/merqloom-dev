# Assisted merchant activation

An applicant signs in through the existing merchant account. A deployment operator identifies that applicant, the single live Medusa Store and an independently invited native Admin owner by exact IDs. Assignment grants private setup access to the applicant. The Medusa user signs in separately to administer products.

## Persistence and authorization

The merchant applicant module owns `merchant_activation`. Its singleton primary key permits one binding per deployment, including under concurrent assignment. The row binds one applicant ID to one Store ID and one native owner ID. The binding is immutable. Revocation is terminal for this slice and retains the private draft for operator review. Ownership transfer requires a separate procedure.

The deployment operator verifies the target database and the applicant independently. In the operator's private console, use the verified applicant's ID from `merchant_applicant`, the live Store ID from Medusa Settings, and the invited user's ID from Medusa Users. Verify the intended user can sign in to native Admin and open Products before binding the IDs. From the verified deployment's backend directory, supply those exact values:

```sh
MERQLOOM_ACTIVATION_ACTION=assign \
MERQLOOM_ACTIVATION_APPLICANT_ID="$verified_applicant_id" \
MERQLOOM_ACTIVATION_STORE_ID="$verified_store_id" \
MERQLOOM_ACTIVATION_OWNER_ID="$verified_native_user_id" \
pnpm exec medusa exec ./src/scripts/merchant-activation.ts
```

Use `revoke` with the same values to remove setup access. Operator access requires deployment shell credentials. The command validates exact IDs and live native records on assignment. Repeating the exact active assignment or the exact revocation is safe. Competing or changed bindings fail. Revocation is available even if the native Store or user is unavailable.

`GET /merchant/applicant/activation` and `POST /merchant/applicant/activation` use the existing verified applicant bearer identity and recheck persisted assignment, the single native Store and the native owner. A waiting or unavailable assignment reveals no draft or native identifiers. A saved name is an activation draft only. Store identity and product data remain under native Medusa ownership. The private response contains applicant email and the relevant display status. An active assignment includes the live Store display name and draft revision.

Save accepts a normalized shop name and the revision the applicant edited. Save and revoke serialize on the binding row. A repeat of the current name returns the saved revision. An edit based on a stale revision conflicts and returns the latest visible state, so the form can preserve the proposed value and offer an explicit retry. The stored draft survives Redis session expiry and process restarts. Revocation blocks subsequent reads and saves from existing sessions. It does not revoke the separately provisioned native Admin account, which an operator manages through Medusa.

The Storefront reads and writes using its existing server-side applicant session. The browser-facing Admin link carries zero credentials and zero private IDs. The workspace points to native `/app/products` on the configured browser-facing Admin origin. The hosted storefront needs an HTTPS `MERQLOOM_MERCHANT_ADMIN_ORIGIN` to show that link. Loopback development permits HTTP and uses the existing Admin port by default. Private responses use `Cache-Control: private, no-store`.

Medusa Admin's sign-in form uses the native `GET /auth/user/providers` discovery route to find the configured `emailpass` provider. The auth middleware allows discovery on that exact route for GET and HEAD. The configured provider list and the existing account authentication and invite checks remain in force. [Medusa auth provider configuration](https://docs.medusajs.com/resources/commerce-modules/auth/auth-providers#auth-providers-list)

Apply the activation migration through the normal backend release migration step before rollout. The migration creates only the empty binding table. Assignment and fixture creation are explicit operator actions. The development Compose startup runs migrations from the current checkout, so start retained services only on an accepted revision.
