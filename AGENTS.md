# Embedded Payments — Fee Splitting

> Process card-not-present GP-API payments (card entered in Global Payments Hosted Fields) with server-side fee splitting across PHP, Node.js, .NET, and Java.

## Critical Patterns

1. **Use GP-API app credentials, not the root Docker keys.** All four backends configure `GpApiConfig`/the GP-API SDK with `GP_APP_ID` and `GP_APP_KEY` (`php/process-embedded-payments-payment.php` via `configureSdk()`, `nodejs/server.js`, `dotnet/Program.cs` via `ConfigureGlobalPaymentsSDK()`, `java/src/main/java/com/globalpayments/example/ProcessPaymentServlet.java` via `init()`). The root [`docker-compose.yml`](docker-compose.yml) still references `PUBLIC_API_KEY`/`SECRET_API_KEY`, `/config` health checks, and missing `python/` and `go/` services, so treat it as stale until it is repaired.
2. **`platform_fee_rate` comes from the request, `PLATFORM_FEE_RATE` is the default.** When the request omits `platform_fee_rate`, every backend uses `PLATFORM_FEE_RATE` from the environment, then `10`. A rate that is not a number or is outside 5 to 25 is rejected with a 400 before the card is charged. If you change the default split, update all four handlers and their docs together.
3. **Seller IDs live in two places.** Each frontend hardcodes the seller dropdown in `loadSellers()` (`php/index.html`, `nodejs/index.html`, `dotnet/wwwroot/index.html`, `java/src/main/webapp/index.html`), while each backend validates against `data/mock-sellers.json` through `SellerManager`. If you add or rename a seller in only one place, checkout succeeds in the UI but the POST fails with `Invalid seller selected`.
4. **Duplicate-submit behavior is inconsistent today.** Node.js, .NET, and Java call `.withAllowDuplicates(true)` before `execute()`, but PHP does not. If you are comparing implementations or trying to make repeated identical test charges succeed everywhere, align the PHP handler with the others first.
5. **Raw card data never reaches the backend.** Each page loads `https://js.globalpay.com/5.1.3/globalpayments.js`, calls `POST /get-access-token`, then runs `GlobalPayments.configure({ accessToken, env, apiVersion: '2021-03-22' })` and `GlobalPayments.creditCard.form('#credit-card', { style: 'gp-default' })`. The card number, expiry, CVV and card holder name are entered in the Global Payments iframes. On `token-success` the page posts the single use token as `payment_token`, and the handler builds `CreditCardData` with only the token set. Do not add card fields back to the page or the handlers.
6. **The access token needs the tokenization permission.** `/get-access-token` builds its own `GpApiConfig` from `GP_APP_ID`/`GP_APP_KEY` with `permissions = PMT_POST_Create_Single` and `secondsToExpire = 600`. A sandbox app without that permission gets `403 ACTION_NOT_AUTHORIZED`, detailed code `40212` ("Permission not enabled to execute action"), when the iframes tokenize the card.

## Repository Structure

### PHP (built-in server)
- [`php/get-access-token.php`](php/get-access-token.php): `POST /get-access-token`; builds a `GpApiConfig` with `PMT_POST_Create_Single` and returns the access token from `GpApiService::generateTransactionKey()`.
- [`php/process-embedded-payments-payment.php`](php/process-embedded-payments-payment.php): SDK setup in `configureSdk()`; top-level POST handler parses `$_POST`, validates input, computes the split, and charges the `payment_token`.
- [`php/router.php`](php/router.php): built-in router for `/`, `/get-access-token` and `/process-embedded-payments-payment`.
- [`php/lib/SellerManager.php`](php/lib/SellerManager.php) — `loadSellers()`, `getAllSellers()`, `getSellerById()`, `isValidSeller()`.
- [`php/lib/SplitCalculator.php`](php/lib/SplitCalculator.php) — constructor enforces the 5–25% range; `calculateSplit()` returns the fee breakdown.
- [`php/lib/Utils.php`](php/lib/Utils.php) — `sanitizePostalCode()` for AVS-safe ZIP/postal input.
- [`php/data/mock-sellers.json`](php/data/mock-sellers.json) — mock seller registry; there is no database.
- [`php/index.html`](php/index.html): `loadSellers()`, `processPayment()`, `initializeEmbeddedPaymentsForm()` (gets the access token and mounts the Hosted Fields), `displaySplitResults()`, `resetPaymentForm()`.

### Node.js (Express)
- [`nodejs/server.js`](nodejs/server.js): GP-API setup, `sanitizePostalCode()`, the anonymous `app.post('/get-access-token', ...)` handler at line ~65, and the anonymous `app.post('/process-embedded-payments-payment', ...)` handler at line ~100.
- [`nodejs/lib/SellerManager.js`](nodejs/lib/SellerManager.js) — `loadSellers()`, `getAllSellers()`, `getSellerById()`, `isValidSeller()`.
- [`nodejs/lib/SplitCalculator.js`](nodejs/lib/SplitCalculator.js) — constructor validates the fee range; `calculateSplit()` returns the split object used in the response.
- [`nodejs/data/mock-sellers.json`](nodejs/data/mock-sellers.json) — mock seller registry.
- [`nodejs/index.html`](nodejs/index.html): `loadSellers()`, `processPayment()`, `initializeEmbeddedPaymentsForm()` (gets the access token and mounts the Hosted Fields), `displaySplitResults()`, `resetPaymentForm()`.

### .NET (ASP.NET Core minimal API)
- [`dotnet/Program.cs`](dotnet/Program.cs): startup and SDK wiring in `ConfigureGlobalPaymentsSDK()`; route registration in `ConfigureEndpoints()`; the `/get-access-token` handler in `ConfigureAccessTokenEndpoint()` (line ~99); the payment handler is the anonymous `app.MapPost(...)` in `ConfigureEmbeddedPaymentsEndpoint()` at line ~161; `SanitizePostalCode()` for AVS input cleanup.
- [`dotnet/Services/SellerManager.cs`](dotnet/Services/SellerManager.cs) — `LoadSellers()`, `GetAllSellers()`, `GetSellerById()`, `IsValidSeller()`.
- [`dotnet/Services/SplitCalculator.cs`](dotnet/Services/SplitCalculator.cs) — constructor range validation plus `CalculateSplit()`.
- [`dotnet/Models/`](dotnet/Models) — response and seller models.
- [`dotnet/data/mock-sellers.json`](dotnet/data/mock-sellers.json) — mock seller registry.
- [`dotnet/wwwroot/index.html`](dotnet/wwwroot/index.html): `loadSellers()`, `processPayment()`, `initializeEmbeddedPaymentsForm()` (gets the access token and mounts the Hosted Fields), `displaySplitResults()`, `resetPaymentForm()`.

### Java (Jakarta Servlet + embedded Tomcat via Cargo)
- [`java/src/main/java/com/globalpayments/example/AccessTokenServlet.java`](java/src/main/java/com/globalpayments/example/AccessTokenServlet.java): `POST /get-access-token`; builds a `GpApiConfig` with `PMT_POST_Create_Single` and returns the access token from `GpApiService.generateTransactionKey()`.
- [`java/src/main/java/com/globalpayments/example/ProcessPaymentServlet.java`](java/src/main/java/com/globalpayments/example/ProcessPaymentServlet.java) — SDK wiring in `init()`, postal cleanup in `sanitizePostalCode()`, request handling in `doPost()`.
- [`java/src/main/java/com/globalpayments/example/services/SellerManager.java`](java/src/main/java/com/globalpayments/example/services/SellerManager.java) — `loadSellers()`, `getAllSellers()`, `getSellerById()`, `isValidSeller()`.
- [`java/src/main/java/com/globalpayments/example/services/SplitCalculator.java`](java/src/main/java/com/globalpayments/example/services/SplitCalculator.java) — constructor range validation plus `calculateSplit()`.
- [`java/src/main/java/com/globalpayments/example/models/`](java/src/main/java/com/globalpayments/example/models) — seller and split DTOs.
- [`java/data/mock-sellers.json`](java/data/mock-sellers.json) — mock seller registry.
- [`java/src/main/webapp/index.html`](java/src/main/webapp/index.html): `loadSellers()`, `processPayment()`, `initializeEmbeddedPaymentsForm()` (gets the access token and mounts the Hosted Fields), `displaySplitResults()`, `resetPaymentForm()`.

### Shared
- [`README.md`](README.md) — high-level overview, but several details are out of sync with code.
- [`docker-compose.yml`](docker-compose.yml) — stale multi-service file referencing missing `python/` and `go/` implementations plus the wrong env var names for this repo.
- [`docker-run.sh`](docker-run.sh) — wrapper around the same stale compose setup.
- [`index.html`](index.html) — root copy of the same demo form; this is the page Node serves if you run the root `package.json` script instead of `cd nodejs && ./run.sh`.
- [`package.json`](package.json) — root convenience script that launches `node nodejs/server.js` from the repo root.

## API Surface

All implementations expose the same payment path, but request parsing is not perfectly identical: the browser UIs submit `multipart/form-data`; PHP, .NET, and Java are written around form fields, while Node.js also accepts JSON because `express.json()` is enabled before the route.

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/get-access-token` | No body. Create a GP-API access token (`PMT_POST_Create_Single`, 600 seconds) for the Hosted Fields and return `{ success, token, environment }`, where `environment` is `sandbox` or `production`. On failure it returns HTTP 500 `{ success: false, message: "Could not create the access token" }`. |
| POST | `/process-embedded-payments-payment` | Takes `payment_token`, `amount`, `seller_id`, `platform_fee_rate` and `billing_zip`. `payment_token`, `billing_zip`, `amount` and `seller_id` are required. Validate seller and amount, compute the split, charge the single use token through GP-API, and return `transactionId` plus `splitDetails`. |

## Environment Variables

```bash
GP_APP_ID=...              # required in all languages; GP-API app ID from the developer portal
GP_APP_KEY=...             # required in all languages; GP-API app key from the developer portal
GP_API_ENVIRONMENT=TEST    # optional; any value other than PRODUCTION resolves to the test environment
PORT=8000                  # local server port; Node.js and .NET read it directly, and PHP's run.sh also honors it
PLATFORM_FEE_RATE=10.0     # default platform fee when the request has no platform_fee_rate
```

All four `.env.sample` files currently match. Backend code reads `GP_APP_ID`, `GP_APP_KEY`, and `GP_API_ENVIRONMENT` everywhere; Node.js and .NET also read `PORT` directly, and PHP's `run.sh` uses `PORT` and `HOST` (default 127.0.0.1) when starting `php -S`.

## Sandbox Credentials

| Item | Value | Notes |
|------|-------|-------|
| Gateway | GP-API | Confirmed by `GpApiConfig` usage in all four backends and `GP_APP_ID`/`GP_APP_KEY` env vars. |
| Successful Visa test card | `4263970000005262` | Shown in every frontend as the demo card (any future expiry and any CVV) and listed by Global Payments test-card docs for sandbox use. |
| Successful Mastercard test card | `5425230000004415` | GP sandbox test card. |
| Successful Amex test card | `374101000000608` | GP sandbox test card. |
| Tokenization permission | `PMT_POST_Create_Single` | Requested by `/get-access-token`. A sandbox app without it gets `403 ACTION_NOT_AUTHORIZED`, detailed code `40212`, "Permission not enabled to execute action", when the iframes tokenize. |
| Credentials source | `https://developer.globalpayments.com/` | Create a developer app there to obtain `GP_APP_ID` and `GP_APP_KEY`. |

## Architecture Summary

**Browser payment flow:** `index.html` loads `globalpayments.js` → `POST /get-access-token` → `GlobalPayments.configure(...)` and `GlobalPayments.creditCard.form('#credit-card', ...)` mount the card iframes → on `token-success` the page sends a `FormData` POST with `payment_token` to `/process-embedded-payments-payment` → backend validates seller and amount → backend charges the token with the GP-API SDK → UI renders `splitDetails`.

**Seller lookup flow:** hardcoded seller dropdown in each frontend → backend `SellerManager` loads `data/mock-sellers.json` → request fails if the frontend IDs drift from the JSON file.

**Fee calculation flow:** request `amount` + optional `platform_fee_rate` → `SplitCalculator` computes processing fee, platform fee, and seller payout → backend returns the breakdown alongside the transaction ID.

## Security Notes

This is a demo, not a production-ready payment service. Card PAN, expiry, CVV and card holder name are entered in Global Payments iframes (Hosted Fields) and never reach the backend, which only receives a single use `payment_token`. There is no auth layer (including on `/get-access-token`), seller storage is flat JSON, and on errors the PHP implementation in [`php/process-embedded-payments-payment.php`](php/process-embedded-payments-payment.php) logs `payment_token_present`, not card data.

## How to Run

```bash
cd php && ./run.sh       # PHP — :8000 (loopback by default, HOST=0.0.0.0 to expose)
cd nodejs && ./run.sh    # Node.js — :8000 via process.env.PORT || 8000
cd dotnet && ./run.sh    # .NET — :8000 via Environment.GetEnvironmentVariable("PORT") ?? "8000"
cd java && ./run.sh      # Java — :8000 via cargo.servlet.port in java/pom.xml
```

Avoid using the root `docker-compose.yml` as the canonical run path until it is fixed for this repo.

## How to Verify

```bash
# Landing page
curl -I http://localhost:8000/
# Expected: HTTP 200 from the static demo page

# Access token for the Hosted Fields
curl -X POST http://localhost:8000/get-access-token
# Expected: {"success":true,"token":"...","environment":"sandbox"}
# If GP_APP_ID/GP_APP_KEY are wrong: HTTP 500 {"success":false,"message":"Could not create the access token"}

# Successful payment (works against every language because the UI also uses multipart form data).
# payment_token must be a real single use token from the page's Hosted Fields (paymentReference on token-success), PMT_xxx is a placeholder.
curl -X POST http://localhost:8000/process-embedded-payments-payment \
  -F payment_token='PMT_xxx' \
  -F billing_zip='12345' \
  -F amount='100.00' \
  -F seller_id='seller_001' \
  -F platform_fee_rate='10'
# Expected: {"success":true,"data":{"transactionId":"...","splitDetails":{...}}}

# Seller validation failure
curl -X POST http://localhost:8000/process-embedded-payments-payment \
  -F payment_token='PMT_xxx' \
  -F billing_zip='12345' \
  -F amount='100.00' \
  -F seller_id='seller_999'
# Expected: HTTP 400 with "Invalid seller selected"
```

## Making Changes

All four language folders implement the same checkout flow and should stay behaviorally aligned. If you change the request fields, seller IDs, split math, response schema, or the `/get-access-token` endpoint, apply the change to `php/`, `nodejs/`, `dotnet/`, and `java/` together.

Do not modify only one copy of the frontend: this repo has a root [`index.html`](index.html) plus per-language copies in [`php/index.html`](php/index.html), [`nodejs/index.html`](nodejs/index.html), [`dotnet/wwwroot/index.html`](dotnet/wwwroot/index.html), and [`java/src/main/webapp/index.html`](java/src/main/webapp/index.html).

Do not change seller IDs in only one place: each language has its own `data/mock-sellers.json`, and each frontend hardcodes the same seller list in `loadSellers()`.

Do not touch [`docker-compose.yml`](docker-compose.yml), [`docker-run.sh`](docker-run.sh), or the root [`package.json`](package.json) in isolation without checking whether the change is meant for the shared repo wrapper or a specific language implementation. Also note that only PHP, Node.js, .NET, and Java are present today; Python and Go are referenced by compose scripts but are not in the tree.

## SDK Versions

- PHP: `globalpayments/php-sdk` `^13.1`
- Node.js: `globalpayments-api` `^3.10.6`
- .NET: `GlobalPayments.Api` `9.0.16`
- Java: `com.heartlandpaymentsystems:globalpayments-sdk` `14.2.20`
