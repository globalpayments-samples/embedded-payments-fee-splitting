# Node.js — Embedded Payments Fee Splitting

Node.js/Express implementation of embedded payments processing with automatic fee splitting using the Global Payments GP-API. The card number, expiry, CVV and card holder name are entered in Global Payments Hosted Fields (iframes), so raw card data never reaches the server. The server creates an access token for the iframes and charges the single use token they return.

## Requirements

- Node.js 24+
- npm
- Global Payments developer account with GP-API credentials

## Project Structure

```
nodejs/
├── server.js           # Express server: POST /get-access-token, POST /process-embedded-payments-payment
├── index.html          # Payment form frontend
├── package.json        # globalpayments-api + dotenv + multer
├── lib/
│   ├── SellerManager.js   # Loads and validates sellers
│   └── SplitCalculator.js # Fee split logic
├── data/
│   └── mock-sellers.json       # Mock seller registry
├── .env.sample
├── Dockerfile
├── run.sh
├── .devcontainer/
└── .codesandbox/
```

## Setup

**1. Install dependencies**
```bash
npm install
```

**2. Configure credentials**
```bash
cp .env.sample .env
```

Edit `.env`:
```env
GP_APP_ID=your_app_id_here
GP_APP_KEY=your_app_key_here
GP_API_ENVIRONMENT=TEST
PLATFORM_FEE_RATE=10
PORT=8000
```

**3. Start the server**
```bash
npm start
# Open http://localhost:8000
```

Or use the convenience script:
```bash
./run.sh
```

## Environment Variables

| Variable | Description | Required | Example |
|----------|-------------|----------|---------|
| `GP_APP_ID` | GP-API application ID | yes | `P21Reaz4vIdxKiGB9sRY1lzuM8aK` |
| `GP_APP_KEY` | GP-API application key | yes | `oCGX7NwcNREGTjsq` |
| `GP_API_ENVIRONMENT` | `TEST` or `PRODUCTION` | no | `TEST` |
| `PLATFORM_FEE_RATE` | Default platform fee % (5–25) | no | `10` |
| `PORT` | Server port | no | `8000` |

## SDK Configuration

```javascript
import {
    ServicesContainer,
    GpApiConfig,
    Channel,
} from 'globalpayments-api';
import * as dotenv from 'dotenv';

dotenv.config();

const config = new GpApiConfig();
config.appId = process.env.GP_APP_ID;
config.appKey = process.env.GP_APP_KEY;
config.environment = process.env.GP_API_ENVIRONMENT === 'PRODUCTION'
    ? 'production'
    : 'test';
config.channel = Channel.CardNotPresent;
config.country = 'US';
ServicesContainer.configureService(config);
```

The `/get-access-token` handler builds a second `GpApiConfig` for the access token:

```javascript
import { GpApiConfig, GpApiService, Channel } from 'globalpayments-api';

const tokenConfig = new GpApiConfig();
tokenConfig.appId = process.env.GP_APP_ID;
tokenConfig.appKey = process.env.GP_APP_KEY;
tokenConfig.environment = config.environment;
tokenConfig.channel = Channel.CardNotPresent;
tokenConfig.country = 'US';
tokenConfig.permissions = ['PMT_POST_Create_Single'];
tokenConfig.secondsToExpire = 600;

const accessToken = await GpApiService.generateTransactionKey(tokenConfig);
// accessToken.accessToken is returned to the page
```

## API Endpoints

### POST /get-access-token

Returns a short lived GP-API access token for the Hosted Fields on the page. It is created with `GpApiService.generateTransactionKey` with the `PMT_POST_Create_Single` permission and `secondsToExpire` of 600, so it can only create a single use payment token. The request has no body.

The GP API app behind `GP_APP_ID` and `GP_APP_KEY` needs the tokenization permission (`PMT_POST_Create_Single`) for this to work. A sandbox app without it gets `403 ACTION_NOT_AUTHORIZED` (detailed code `40212`, "Permission not enabled to execute action") when the iframes tokenize the card.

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

Charges the single use token from the Hosted Fields and returns a transaction ID with fee split breakdown. Accepts both `application/json` and `multipart/form-data`.

**Request fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `payment_token` | string | yes | Single use token from the Hosted Fields (`paymentReference` in the `token-success` event) |
| `billing_zip` | string | yes | Billing postal code |
| `amount` | string | yes | Amount (minimum `"0.50"`) |
| `seller_id` | string | yes | Seller ID from `data/mock-sellers.json` |
| `platform_fee_rate` | float | no | Platform fee % 5–25 (default: env value or `10`) |

**Example request** (the token comes from the page, `PMT_xxx` is a placeholder):
```json
{
  "payment_token": "PMT_xxx",
  "billing_zip": "12345",
  "amount": "100.00",
  "seller_id": "seller_001",
  "platform_fee_rate": 10
}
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

**Error response (400):**
```json
{
  "success": false,
  "message": "Payment processing failed",
  "error": {
    "code": "API_ERROR",
    "details": "Error message"
  }
}
```

Error codes: `PAYMENT_DECLINED`, `API_ERROR`, `SERVER_ERROR`

## Fee Calculation

```javascript
// SplitCalculator logic
const processingFee = (amount * 0.029) + 0.30;
const platformFee   = amount * (platformFeeRate / 100);
const sellerPayout  = amount - processingFee - platformFee;
```

| Component | Formula | Example ($100.00, 10%) |
|-----------|---------|------------------------|
| Processing Fee | `(amount × 2.9%) + $0.30` | $3.20 |
| Platform Fee | `amount × platformFeeRate` | $10.00 |
| Seller Payout | `amount − processingFee − platformFee` | $86.80 |

## Payment Processing Flow

```javascript
// 1. Validate fields and seller
if (!SellerManager.isValidSeller(seller_id)) { /* 400 */ }
const seller = SellerManager.getSellerById(seller_id);

// 2. Calculate fee split
const calculator = new SplitCalculator(platformFeeRate);
const splitDetails = calculator.calculateSplit(amountNum);

// 3. Build CreditCardData from the single use token (no card data on the server)
const card = new CreditCardData();
card.token = payment_token;

// 4. Process charge
const address = new Address();
address.postalCode = sanitizePostalCode(billing_zip);

const response = await card.charge(amountNum)
    .withAllowDuplicates(true)
    .withCurrency('USD')
    .withAddress(address)
    .execute();
```

## Test Cards

| Brand | Card Number | CVV | Expiry |
|-------|-------------|-----|--------|
| Visa | 4263970000005262 | 123 | Any future date |
| Mastercard | 5425230000004415 | 123 | Any future date |
| Discover | 6011000000000087 | 123 | Any future date |
| Amex | 374101000000608 | 1234 | Any future date |

## Docker

```bash
docker build -t embedded-fee-splitting-nodejs .
docker run -p 8001:8000 \
  -e GP_APP_ID=your_app_id \
  -e GP_APP_KEY=your_app_key \
  -e GP_API_ENVIRONMENT=TEST \
  embedded-fee-splitting-nodejs
# Open http://localhost:8001
```

Or via docker-compose from the project root:
```bash
docker-compose up nodejs
```

## Troubleshooting

**"Invalid seller selected" (400)**
`seller_id` must match a key in `data/mock-sellers.json`. The payment form populates the seller dropdown automatically, so direct API callers must use exact seller IDs from the file.

**"Missing required fields" (400)**
All of `payment_token`, `billing_zip`, `amount`, and `seller_id` are required. The endpoint accepts both JSON body and `multipart/form-data`.

**"Payment processing failed" — GP-API error**
Confirm `GP_APP_ID` and `GP_APP_KEY` in `.env` are for the TEST environment. Restart the server after editing `.env` — environment variables are read at boot. Check the console for the full error message from GP-API.

**`import` syntax error on startup**
The project uses ES module syntax. Confirm `"type": "module"` is present in `package.json` and you are running Node.js 24+. Check with `node --version`.

**Card form does not load, or "Could not load the payment form"**
The page calls `POST /get-access-token` first. If it returns 500 with "Could not create the access token", check that `GP_APP_ID` and `GP_APP_KEY` in `.env` are correct for the environment set in `GP_API_ENVIRONMENT`, then check the server console for the SDK error. The app must also have the tokenization permission (`PMT_POST_Create_Single`).

**403 `ACTION_NOT_AUTHORIZED`, code `40212` when submitting the card**
"Permission not enabled to execute action". The GP API app does not have the tokenization permission (`PMT_POST_Create_Single`), so the iframes cannot create the single use token. Use a GP API app that has the permission.

**Seller payout is negative**
For very small amounts or large fee rates, payout can go negative. Validate `platform_fee_rate` at the API boundary for non-form callers; the form enforces 5–25%.
