# Merchant access

The Platform links to registration and merchant sign-in. A signed-in applicant can return to assisted setup. Operator approval and store binding remain separate from registration.

## Identity decision

Medusa 2.23.0 keys a native password credential by provider and email. Its emailpass implementation also uses the service class identifier to read the password identity. The merchant provider inherits that implementation and sets the identifier to merchant-emailpass. The native customer and invited operator retain emailpass. Applicant setup links by verified auth identity ID with a unique database constraint. Protected reads require a live applicant and the corresponding bound actor. The browser receives an opaque HttpOnly session cookie. Redis holds the token with a 30-minute expiry. Sign-out invalidates the server session.

## Executed verification

All test accounts and orders were synthetic. Writes used an unpublished Docker network with independent PostgreSQL and Redis volumes.

- A buyer and an applicant sharing one email had separate provider identities and passwords. An invited native operator and an applicant sharing another email also had separate identities. Each native account reached its own account endpoint. Each applicant reached its setup record.
- Credential creation followed by a later login recovered interrupted setup. Two simultaneous setup calls returned the same applicant ID.
- On a 390 px browser, Tab moved from password to submit and Enter submitted the form. Registration, resume from the Platform, duplicate registration feedback, incorrect-password recovery, sign-out and sign-in completed. The old cookie redirected to sign-in after logout. The new login received a fresh session and landed at the fixed setup destination.
- Axe reported zero text-contrast violations in the six rendered states below.

| 390 px view | Light | Dark |
| --- | --- | --- |
| Registration | [Light](start-light.jpg) | [Dark](start-dark.jpg) |
| Assisted setup | [Light](setup-light.jpg) | [Dark](setup-dark.jpg) |
| Sign-in error | [Light](sign-in-error-light.jpg) | [Dark](sign-in-error-dark.jpg) |

The retained development stack was restored with its existing volumes on accepted source. Both services reported matching checkout signing configuration. The applicant migration and all registration checks were exercised against disposable data.

The integration suite shares the supplier HTTP suite's disposable target check. Before writing, it checks the explicit database selection and marker, then requests regions from the loopback API with that database's live key and matches its PHP region ID. Focused cases covered missing and unequal database settings, a remote origin, an unrecognized key and a different region. Onboarding states that an operator must assign a store and links to the working catalog.
