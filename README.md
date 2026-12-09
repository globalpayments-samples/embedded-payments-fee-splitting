# Embedded Payments — Fee Splitting

Complete implementation of an embedded payments integration with automatic fee splitting across 4 programming languages. Uses the Global Payments GP-API to process card payments and calculate per-transaction splits between a platform and its sellers. The card number, expiry, CVV and card holder name are entered in Global Payments Hosted Fields (iframes loaded from `globalpayments.js`), which return a single use token, so raw card data never reaches your server. All implementations use the official Global Payments SDK (`GpApiConfig`).

This project targets marketplace and platform use cases where the platform takes a configurable fee and pays out the remainder to the seller on each transaction.

## Available Implementations

| Language | Framework | SDK |
|----------|-----------|-----|
| [**PHP**](./php/) | Built-in Server | globalpayments/php-sdk |
| [**Node.js**](./nodejs/) | Express.js | globalpayments-api |
| [**.NET**](./dotnet/) | ASP.NET Core | GlobalPayments.Api |
| [**Java**](./java/) | Jakarta Servlet | com.heartlandpaymentsystems:globalpayments-sdk |

Preview links (runs in browser via CodeSandbox):
- [PHP Preview](https://githubbox.com/globalpayments-samples/embedded-payments-fee-splitting/tree/main/php)
- [Node.js Preview](https://githubbox.com/globalpayments-samples/embedded-payments-fee-splitting/tree/main/nodejs)
- [.NET Preview](https://githubbox.com/globalpayments-samples/embedded-payments-fee-splitting/tree/main/dotnet)
- [Java Preview](https://githubbox.com/globalpayments-samples/embedded-payments-fee-splitting/tree/main/java)

## How It Works

```
Browser                          Backend                         GP-API
   │                                │                               │
   │── POST /get-access-token ────> │── generateTransactionKey ───> │
   │                                │   PMT_POST_Create_Single      │
   │                                │   secondsToExpire 600         │
   │<─ { success, token,            │<─ access token ───────────────│
   │     environment } ─────────────│                               │
   │                                │                               │
   │  GlobalPayments.configure({ accessToken, env })                │
   │  GlobalPayments.creditCard.form('#credit-card')                │
   │  [Card number, expiry, CVV and name are typed in GP iframes]   │
   │── card data from the iframes ────────────────────────────────> │
   │<─ single use token (paymentReference) ─────────────────────────│
   │                                │                               │
   │── POST /process-embedded-payments-payment ──────────────────>  │
   │   payment_token, billing_zip   │                               │
   │   amount, seller_id            │── SellerManager.validate() ──>│ (local)
   │   platform_fee_rate            │── SplitCalculator.split() ───>│ (local)
   │                                │                               │
   │                                │── card.charge(amount) ───────>│
   │                                │   (CreditCardData, token only)│
   │                                │   withCurrency('USD')         │
   │                                │   withAddress(billingZip)     │
   │                                │<─ { transactionId } ──────────│
   │                                │                               │
   │<─ { transactionId,             │                               │
   │     splitDetails } ────────────│                               │
```

### Fee Split Parties

```mermaid
sequenceDiagram
    participant B as Browser (Customer)
    participant P as Platform Backend
    participant GP as GP API

    B->>P: POST /get-access-token
    P->>GP: GpApiService.generateTransactionKey<br/>(PMT_POST_Create_Single, 600 seconds)
    GP-->>P: access token
    P-->>B: { success, token, environment }
    B->>GP: Hosted Fields iframes tokenize the card<br/>(globalpayments.js, accessToken)
    GP-->>B: single use token (paymentReference)
    B->>P: POST /process-embedded-payments-payment<br/>(payment_token, billing_zip, amount, seller_id, platform_fee_rate)
    Note over P: Calculate fee split server-side:<br/>processingFee = (amount × 2.9%) + $0.30<br/>platformFee = amount × platform_fee_rate<br/>sellerPayout = amount − processingFee − platformFee
    P->>GP: card.charge(amount) with the single use token
    GP-->>P: { transactionId, status: "CAPTURED" }
    P-->>B: { transactionId, splitDetails: { processingFee, platformFee, sellerPayout } }
```

## Fee Splitting

Each transaction is split into three components, calculated server-side:

| Component | Formula | Example ($100.00) |
|-----------|---------|-------------------|
| Processing Fee | `(amount × 2.9%) + $0.30` | $3.20 |
| Platform Fee | `amount × platformFeeRate` | $10.00 (10%) |
| Seller Payout | `amount − processingFee − platformFee` | $86.80 |

The `platform_fee_rate` defaults to 10% but can be passed per-request (valid range: 5–25%).

## Use Cases

| Scenario | How to Configure |
|----------|-----------------|
| Fixed platform fee | Set `PLATFORM_FEE_RATE=10` in `.env` |
| Per-transaction rate | Pass `platform_fee_rate` in request body |
| Marketplace checkout | Populate `seller_id` from seller list |
| Platform as primary | Keep seller list in `data/mock-sellers.json` |

## Prerequisites

- Global Payments developer account
- GP-API credentials (`GP_APP_ID` and `GP_APP_KEY`) from the [developer portal](https://developer.globalpayments.com/)
- A GP API app with the tokenization permission (`PMT_POST_Create_Single`), which the access token needs. A sandbox app without it gets `403 ACTION_NOT_AUTHORIZED` (detailed code `40212`, "Permission not enabled to execute action") when the iframes tokenize the card
- Docker, or runtime for your chosen language (PHP 8.2.35+/8.3.36+/8.4.27+/8.5.12+, Node.js 24+, .NET 10+, Java 21+)

## Quick Start

### 1. Clone the Repository

```bash
git clone https://github.com/globalpayments-samples/embedded-payments-fee-splitting.git
cd embedded-payments-fee-splitting
```

### 2. Choose a Language and Configure

```bash
cd php   # or nodejs, dotnet, java
cp .env.sample .env
```

Edit `.env`:
```env
GP_APP_ID=your_app_id_here
GP_APP_KEY=your_app_key_here
GP_API_ENVIRONMENT=TEST
PLATFORM_FEE_RATE=10
```

### 3. Install, Build, and Run

**PHP:**
```bash
./run.sh
```
Open the local URL printed by the PHP server.

**Node.js:**
```bash
npm install && npm start
# Open http://localhost:8000
```

**.NET:**
```bash
dotnet restore && dotnet run
# Open http://localhost:8000
```

**Java:**
```bash
mvn clean package cargo:run
# Open http://localhost:8000
```

### 4. Test a Payment

1. Open the app in your browser
2. Enter an amount (minimum $0.50)
3. Select a seller from the dropdown
4. Enter the test card `4263970000005262` in the card fields, with any future expiry and any CVV
5. Submit the card form and verify the fee split breakdown in the response

## Docker Setup

```bash
cp php/.env.sample .env   # all language services share the same variables
```

Edit `.env` with your GP-API credentials, then:

```bash
docker-compose up
```

| Service | External Port | URL |
|---------|--------------|-----|
| nodejs  | 8001 | http://localhost:8001 |
| php     | 8003 | http://localhost:8003 |
| java    | 8004 | http://localhost:8004 |
| dotnet  | 8006 | http://localhost:8006 |

Run a single service:
```bash
docker-compose up nodejs
```

## API Endpoints

### POST /get-access-token

Returns a short lived GP-API access token for the Hosted Fields on the page. The backend creates it with the SDK (`GpApiService.generateTransactionKey`) with the `PMT_POST_Create_Single` permission and `secondsToExpire` set to 600, so it can only create a single use payment token. The request has no body.

The GP API app behind `GP_APP_ID` and `GP_APP_KEY` needs the tokenization permission for this to work. A sandbox app without it gets `403 ACTION_NOT_AUTHORIZED` (detailed code `40212`, "Permission not enabled to execute action") when the iframes tokenize the card.

**Example request:**
```bash
curl -X POST http://localhost:8000/get-access-token
```

**Success response (200):**
```json
{
  "success": true,
  "token": "<access token>",
  "environment": "sandbox"
}
```

`environment` is `"sandbox"`, or `"production"` when `GP_API_ENVIRONMENT=PRODUCTION`.

**Error response (500):**
```json
{
  "success": false,
  "message": "Could not create the access token"
}
```

### POST /process-embedded-payments-payment

Charges the single use token from the Hosted Fields and returns the transaction ID with a full fee split breakdown. The page posts these fields as `FormData` (`multipart/form-data`).

**Request fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `payment_token` | string | yes | Single use token from the Hosted Fields (`paymentReference` in the `token-success` event) |
| `billing_zip` | string | yes | Billing postal code |
| `amount` | string | yes | Transaction amount (minimum `"0.50"`) |
| `seller_id` | string | yes | Seller identifier (must match a record in `data/mock-sellers.json`) |
| `platform_fee_rate` | float | no | Platform fee percentage 5–25 (default: env `PLATFORM_FEE_RATE` or `10`) |

**Example request** (the token comes from the page, `PMT_xxx` is a placeholder):
```bash
curl -X POST http://localhost:8000/process-embedded-payments-payment \
  -F payment_token='PMT_xxx' \
  -F billing_zip='12345' \
  -F amount='100.00' \
  -F seller_id='seller_001' \
  -F platform_fee_rate='10'
```

**Success response (200):**
```json
{
  "success": true,
  "message": "Payment successful! Transaction ID: TXN_ABC123",
  "data": {
    "transactionId": "TXN_ABC123",
    "amount": 100.00,
    "currency": "USD",
    "splitDetails": {
      "amount": 100.00,
      "processingFee": 3.20,
      "platformFee": 10.00,
      "sellerPayout": 86.80,
      "sellerId": "seller_001",
      "sellerName": "Tech Gadgets Store"
    }
  }
}
```

**Validation error (400):**
```json
{
  "success": false,
  "message": "Missing required fields"
}
```

**Payment/API error (400):**
```json
{
  "success": false,
  "message": "Payment processing failed",
  "error": {
    "code": "API_ERROR",
    "details": "Error message details"
  }
}
```

Error codes: `PAYMENT_DECLINED`, `API_ERROR`, `SERVER_ERROR`

## Payment Processing Flow

Each language implementation follows the same server-side sequence:

**Step 1 — Validate input**
```
payment_token, billing_zip, amount and seller_id present.
seller_id must exist in SellerManager.
amount must be ≥ $0.50.
```

**Step 2 — Calculate fee split**
```
SplitCalculator.calculateSplit(amount, platformFeeRate):
  processingFee = (amount × 0.029) + 0.30
  platformFee   = amount × (platformFeeRate / 100)
  sellerPayout  = amount − processingFee − platformFee
```

**Step 3 — Build CreditCardData**
```
CreditCardData:
  token = payment_token
(no card number, expiry or CVV ever reaches the server)
```

**Step 4 — Charge through GP-API**
```
card.charge(amount)
    .withCurrency('USD')
    .withAddress(billingZip)
    .execute()
Returns transactionId on success.
```

**Step 5 — Return combined result**
```
Response includes transactionId + full splitDetails breakdown.
```

## SDK Configuration

Each language initializes the GP-API SDK identically at startup:

**PHP:**
```php
use GlobalPayments\Api\ServiceConfigs\Gateways\GpApiConfig;
use GlobalPayments\Api\ServicesContainer;
use GlobalPayments\Api\Entities\Enums\Environment;
use GlobalPayments\Api\Entities\Enums\Channel;

$config = new GpApiConfig();
$config->appId = $_ENV['GP_APP_ID'];
$config->appKey = $_ENV['GP_APP_KEY'];
$config->environment = Environment::TEST;
$config->channel = Channel::CardNotPresent;
$config->country = 'US';

ServicesContainer::configureService($config);
```

**Node.js:**
```javascript
import { ServicesContainer, GpApiConfig, Channel } from 'globalpayments-api';

const config = new GpApiConfig();
config.appId = process.env.GP_APP_ID;
config.appKey = process.env.GP_APP_KEY;
config.environment = process.env.GP_API_ENVIRONMENT === 'PRODUCTION' ? 'production' : 'test';
config.channel = Channel.CardNotPresent;
config.country = 'US';
ServicesContainer.configureService(config);
```

**.NET:**
```csharp
using GlobalPayments.Api;
using GlobalPayments.Api.Entities.Enums;

ServicesContainer.ConfigureService(new GpApiConfig
{
    AppId = Environment.GetEnvironmentVariable("GP_APP_ID"),
    AppKey = Environment.GetEnvironmentVariable("GP_APP_KEY"),
    Environment = Entities.Enums.Environment.TEST,
    Channel = Channel.CardNotPresent,
    Country = "US"
});
```

**Java:**
```java
import com.global.api.ServicesContainer;
import com.global.api.serviceConfigs.GpApiConfig;
import com.global.api.entities.enums.Environment;
import com.global.api.entities.enums.Channel;

GpApiConfig config = new GpApiConfig();
config.setAppId(System.getenv("GP_APP_ID"));
config.setAppKey(System.getenv("GP_APP_KEY"));
config.setEnvironment(Environment.TEST);
config.setChannel(Channel.CardNotPresent);
config.setCountry("US");
ServicesContainer.configureService(config);
```

The `/get-access-token` endpoint builds a second `GpApiConfig` from the same `GP_APP_ID`, `GP_APP_KEY` and `GP_API_ENVIRONMENT`, with `permissions = ['PMT_POST_Create_Single']` and `secondsToExpire = 600`, and passes it to `GpApiService.generateTransactionKey`.

## Environment Variables

| Variable | Description | Required | Default |
|----------|-------------|----------|---------|
| `GP_APP_ID` | GP-API application ID | yes | — |
| `GP_APP_KEY` | GP-API application key | yes | — |
| `GP_API_ENVIRONMENT` | `TEST` or `PRODUCTION` | no | `TEST` |
| `PLATFORM_FEE_RATE` | Default platform fee percentage (5–25) | no | `10` |

Obtain credentials from your [Global Payments developer account](https://developer.globalpayments.com/).

## Test Cards

| Brand | Card Number | CVV | Expiry |
|-------|-------------|-----|--------|
| Visa | 4263970000005262 | 123 | Any future date |
| Mastercard | 5425230000004415 | 123 | Any future date |
| Discover | 6011000000000087 | 123 | Any future date |
| Amex | 374101000000608 | 1234 | Any future date |

Additional test cards: [developer.globalpayments.com/resources/test-cards](https://developer.globalpayments.com/resources/test-cards)

## Project Structure

```
embedded-payments-fee-splitting/
├── docker-compose.yml      # Multi-service Docker config
├── README.md               # This file
├── LICENSE
├── php/                    # PHP implementation (Docker: 8003)
│   ├── get-access-token.php
│   ├── process-embedded-payments-payment.php
│   ├── router.php
│   ├── composer.json
│   ├── lib/                # SellerManager, SplitCalculator, Utils
│   ├── data/               # mock-sellers.json
│   ├── .env.sample
│   └── README.md
├── nodejs/                 # Node.js implementation (Docker: 8001)
│   ├── server.js
│   ├── package.json
│   ├── lib/                # SellerManager.js, SplitCalculator.js
│   ├── data/               # mock-sellers.json
│   ├── .env.sample
│   └── README.md
├── dotnet/                 # .NET implementation (Docker: 8006)
│   ├── Program.cs
│   ├── *.csproj
│   ├── Services/           # SellerManager, SplitCalculator
│   ├── Models/             # Seller, SplitDetails
│   ├── data/               # mock-sellers.json
│   ├── .env.sample
│   └── README.md
└── java/                   # Java implementation (Docker: 8004)
    ├── src/
    │   └── main/java/com/globalpayments/example/
    │       ├── AccessTokenServlet.java
    │       ├── ProcessPaymentServlet.java
    │       ├── services/   # SellerManager, SplitCalculator
    │       └── models/     # Seller, SplitDetails
    ├── data/               # mock-sellers.json
    ├── pom.xml
    ├── .env.sample
    └── README.md
```

## Features

- Process GP-API payments with automatic fee splitting
- Hosted Fields (Global Payments iframes) for the card number, expiry, CVV and card holder name
- Support for platform and processing fees
- Fee calculation: `processingFee = (amount × 2.9%) + $0.30`, `platformFee = amount × platformFeeRate`
- 4-language implementations (PHP, Node.js, .NET, Java)
- Docker support

## Security Notes

The card number, expiry, CVV and card holder name are entered in Global Payments iframes (Hosted Fields), so raw card data never reaches your server. The backend only receives a single use token (`payment_token`) and charges it. The access token from `/get-access-token` is limited to the `PMT_POST_Create_Single` permission and expires after 600 seconds.

For production use:
- **HTTPS is required** for the page and both endpoints
- **Do not log payment tokens or access tokens**. The PHP error log records only whether `payment_token` was present (`payment_token_present`)
- **`/get-access-token` has no authentication in this demo**, so add your own checks before exposing it
- **PCI DSS compliance** is still the deployer's responsibility, even though card data does not touch your server

## Troubleshooting

**"Invalid seller selected" (400)**
`seller_id` must exactly match a key in `data/mock-sellers.json`. Use the seller dropdown in the form, which is populated from the configured seller list.

**"Amount must be at least $0.50" (400)**
GP-API enforces a minimum charge of $0.50. Confirm the `amount` field is ≥ 0.50.

**"Missing required fields" (400)**
All of `payment_token`, `billing_zip`, `amount`, and `seller_id` are required. `platform_fee_rate` is optional. If `payment_token` is missing, the Hosted Fields did not return a token, so check the browser console and the `/get-access-token` response.

**"Payment processing failed" — GP-API error**
Confirm `GP_APP_ID` and `GP_APP_KEY` are set correctly for the TEST environment. GP-API credentials from the developer portal start with app ID and app key values. Use test card numbers from the table above — TEST environment does not charge real cards.

**Card form does not load, or "Could not load the payment form"**
The page calls `POST /get-access-token` first. If it returns 500 with "Could not create the access token", check that `GP_APP_ID` and `GP_APP_KEY` are correct for the environment set in `GP_API_ENVIRONMENT`, then check the server log for the SDK error. The app must also have the tokenization permission (`PMT_POST_Create_Single`).

**403 `ACTION_NOT_AUTHORIZED`, code `40212` when submitting the card**
"Permission not enabled to execute action". The GP API app does not have the tokenization permission (`PMT_POST_Create_Single`), so the iframes cannot create the single use token. Use a GP API app that has the permission.

**Seller payout is negative**
If `platform_fee_rate` is very high relative to a small amount, payout can go negative after fees. The fee rate is capped at 25% in the form, but validate server-side for direct API callers.

**Port conflict (Java)**
The Java server runs on embedded Tomcat through the Cargo plugin on port 8000. If 8000 is occupied, stop the conflicting process with `lsof -i :8000` or change `cargo.servlet.port` in `pom.xml`.

**`dotnet run` fails to resolve packages**
Requires .NET 10+. Confirm with `dotnet --version`. Run `dotnet restore` to pull fresh packages. If `GlobalPayments.Api` fails to resolve, clear the NuGet cache: `dotnet nuget locals all --clear`.

## Per-Language Documentation

- [PHP README](./php/README.md)
- [Node.js README](./nodejs/README.md)
- [.NET README](./dotnet/README.md)
- [Java README](./java/README.md)

## External Resources

- [Global Payments Developer Portal](https://developer.globalpayments.com/)
- [GP-API Documentation](https://developer.globalpayments.com/api/references-overview)
- [Test Cards](https://developer.globalpayments.com/resources/test-cards)

## Community

- 🌐 **Developer Portal** — [developer.globalpayments.com](https://developer.globalpayments.com)
- 💬 **Discord** — [Join the community](https://discord.gg/myER9G9qkc)
- 📋 **GitHub Discussions** — [github.com/orgs/globalpayments/discussions](https://github.com/orgs/globalpayments/discussions)
- 📧 **Newsletter** — [Subscribe](https://www.globalpayments.com/en-gb/modals/newsletter)
- 💼 **LinkedIn** — [Global Payments for Developers](https://www.linkedin.com/showcase/global-payments-for-developers/posts/?feedView=all)

Have a question or found a bug? [Open an issue](https://github.com/globalpayments-samples/embedded-payments-fee-splitting/issues) or reach out at [communityexperience@globalpay.com](mailto:communityexperience@globalpay.com).

## License

[MIT](./LICENSE)
