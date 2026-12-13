# Buyer sign-in with Auth0

The public Store keeps items in this browser’s cart. **Continue to your account** opens buyer sign-in or registration. Successful login returns to the cart summary at `/store/account`. Reviewing the summary creates no order, payment, shipment or delivery address. Merchant accounts and native Admin keep their existing sign-in methods.

## Configure the local Store

1. In the Auth0 Dashboard, open **Applications → Applications → Create Application**, choose **Regular Web Applications**, then open **Settings**. Copy the **Domain**, **Client ID** and **Client Secret** into the matching variables below, on your own machine. [Auth0 Next.js quickstart](https://auth0.com/docs/quickstart/webapp/nextjs)
2. In **Allowed Callback URLs**, enter `http://localhost:18000/store/account/auth/callback`. In **Allowed Logout URLs**, enter `http://localhost:18000/store/account`. Save the application settings. Use the same hostname as the browser that created your cart.
3. Open the existing private file `/home/vonspc/merqloom-dev/.env`. Preserve its database and checkout settings. Add or replace just the following keys. Generate the 64-character session secret locally with `openssl rand -hex 32`. The committed `.env.example` lists the keys with empty values. Keep real values out of Git, screenshots and chat.

```dotenv
APP_BASE_URL=http://localhost:18000
AUTH0_DOMAIN=YOUR_TENANT_DOMAIN
AUTH0_CLIENT_ID=YOUR_REGULAR_WEB_APP_CLIENT_ID
AUTH0_CLIENT_SECRET=YOUR_REGULAR_WEB_APP_CLIENT_SECRET
AUTH0_SECRET=YOUR_GENERATED_64_HEX_CHARACTERS
MERQLOOM_AUTH0_GOOGLE_CONNECTION=
MERQLOOM_AUTH0_APPLE_CONNECTION=
```

4. For email registration, enable the database connection for this application in Auth0 and allow sign-ups for that connection. For Google or Apple, create and enable the corresponding social connection in Auth0, enter provider credentials **in Auth0**, and enable the connection for this application. Put the enabled Auth0 connection name in the matching Merqloom variable (typically `google-oauth2` or `apple`). Leave unused connections empty. Follow the provider setup in the Auth0 dashboard for its redirect URI. [Auth0 social connections](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers)
5. Recreate the storefront container so it reads the new environment. For the retained preview use the command under **Retained preview** below. For a standard Compose installation use `docker compose up -d --no-deps --build --force-recreate storefront`. A bare container restart reuses its old environment.
6. Open `http://localhost:18000/store`, add a finish and quantity, open the cart, then **Continue to your account**. Test **Create an account**, sign out and test **Sign in**. Try each social connection you enabled. The summary should match this browser’s cart and the total should not be charged. If a provider is missing, check that connection’s assignment to the application and its exact name.

For a hosted installation set `APP_BASE_URL` to the public HTTPS origin and register its exact callback and logout URLs in the tenant. Use the deployment’s secret store and keep loopback HTTP disabled. Live payments, order placement, and cross-device cart storage are outside this account flow.

## Retained preview

Run from the repository root after editing its private `.env`. This preview uses an overlay to retain the existing backend schema and source revision. Apply the environment to the storefront only.

```sh
docker compose -f compose.yaml -f .cache/buyer-account-preview/compose.yml up -d --no-deps --force-recreate --wait storefront
```

## Disposable order simulations

The public flow is the default. Simulated checkout requires both `MERQLOOM_CHECKOUT_MODE=simulation` and an explicit disposable environment marker, `MERQLOOM_TEST_DISPOSABLE=yes` or the dedicated supplier fixture’s `MERQLOOM_MQ203A_DISPOSABLE=yes`. Configure these only on the test storefront. The supplier rehearsal also requires its existing isolated channel, fixture and buyer settings. [Disposable rehearsal](../verification/MQ-302-DEMO-OPERATOR.md)

## Verification

On an unpublished Docker network, Playwright submitted Add Natural to cart from localhost. A local HTTPS identity fixture exercised the SDK's authorization-code exchange, signup hint, Google and Apple connection selection, browser session persistence and sign-out. Each successful return showed the same Natural tray, quantity one and PHP 450 subtotal. Posting the public checkout action returned to the account page. The order count stayed at two from the preceding simulation rehearsal.

The separate simulation started with zero orders, imports and requests. The direct no-JavaScript journey produced a PHP 460 receipt. The supplier journey imported two units, produced a PHP 330 receipt, preserved the receipt on retry and recorded one mock request and one native fulfillment across two dispatch scans. The buyer saw Preparing until a separate native shipment. The public preview was checked without placing a retained order. Live Auth0 Universal Login and real provider credentials require a tenant smoke test after configuration.
