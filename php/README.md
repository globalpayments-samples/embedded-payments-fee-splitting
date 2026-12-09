# PHP — Embedded Payments Fee Splitting

PHP implementation of embedded payments processing with automatic fee splitting using the Global Payments GP-API. The card number, expiry, CVV and card holder name are entered in Global Payments Hosted Fields (iframes), so raw card data never reaches the server. The server creates an access token for the iframes and charges the single use token they return.

## Requirements

- PHP 8.2.35+, 8.3.36+, 8.4.27+, 8.5.12+
- Composer
- Global Payments developer account with GP-API credentials

## Project Structure

```
php/
├── get-access-token.php                   # POST /get-access-token
├── process-embedded-payments-payment.php  # POST /process-embedded-payments-payment
├── router.php                             # PHP built-in server router
├── index.html                             # Payment form frontend
├── composer.json                          # globalpayments/php-sdk + phpdotenv
├── lib/
│   ├── SellerManager.php                  # Loads and validates sellers
│   ├── SplitCalculator.php                # Fee split logic
│   └── Utils.php                          # Input helpers
├── data/
│   └── mock-sellers.json                       # Mock seller registry
├── .env.sample
├── Dockerfile
├── run.sh
├── .devcontainer/
└── .codesandbox/
```

## Setup

**1. Install dependencies**
```bash
composer install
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
```

**3. Start the server**
```bash
./run.sh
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

## SDK Configuration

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

`get-access-token.php` builds a second `GpApiConfig` for the access token:

```php
use GlobalPayments\Api\Services\GpApiService;

$config = new GpApiConfig();
$config->appId = $_ENV['GP_APP_ID'];
$config->appKey = $_ENV['GP_APP_KEY'];
$config->environment = $isProduction ? Environment::PRODUCTION : Environment::TEST;
$config->channel = Channel::CardNotPresent;
$config->country = 'US';
$config->permissions = ['PMT_POST_Create_Single'];
$config->secondsToExpire = 600;

$accessToken = GpApiService::generateTransactionKey($config);
// $accessToken->accessToken is returned to the page
```

## API Endpoints

### POST /get-access-token

Returns a short lived GP-API access token for the Hosted Fields on the page. It is created with `GpApiService.generateTransactionKey` with the `PMT_POST_Create_Single` permission and `secondsToExpire` of 600, so it can only create a single use payment token. The request has no body. `router.php` only allows `POST` on this path.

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

Charges the single use token from the Hosted Fields and returns a transaction ID with fee split breakdown.

**Request body (form fields, read from `$_POST`):**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `payment_token` | string | yes | Single use token from the Hosted Fields (`paymentReference` in the `token-success` event) |
| `billing_zip` | string | yes | Billing postal code |
| `amount` | string | yes | Amount (minimum `"0.50"`) |
| `seller_id` | string | yes | Seller ID from `data/mock-sellers.json` |
| `platform_fee_rate` | float | no | Platform fee % 5–25 (default: env value or `10`) |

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

## Fee Calculation

```php
// SplitCalculator logic
$processingFee = ($amount * 0.029) + 0.30;
$platformFee   = $amount * ($platformFeeRate / 100);
$sellerPayout  = $amount - $processingFee - $platformFee;
```

| Component | Formula | Example ($100.00, 10%) |
|-----------|---------|------------------------|
| Processing Fee | `(amount × 2.9%) + $0.30` | $3.20 |
| Platform Fee | `amount × platformFeeRate` | $10.00 |
| Seller Payout | `amount − processingFee − platformFee` | $86.80 |

## Payment Processing Flow

```php
// 1. Validate required fields and seller
SellerManager::isValidSeller($sellerId);
$seller = SellerManager::getSellerById($sellerId);

// 2. Calculate fee split
$calculator = new SplitCalculator($platformFeeRate);
$splitDetails = $calculator->calculateSplit($amount);

// 3. Build CreditCardData from the single use token (no card data on the server)
$card = new CreditCardData();
$card->token = $_POST['payment_token'];

// 4. Charge through GP-API
$address = new Address();
$address->postalCode = sanitizePostalCode($billingZip);

$response = $card->charge($amount)
    ->withAllowDuplicates(true)
    ->withCurrency('USD')
    ->withAddress($address)
    ->execute();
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
docker build -t embedded-fee-splitting-php .
docker run -p 8003:8000 \
  -e GP_APP_ID=your_app_id \
  -e GP_APP_KEY=your_app_key \
  -e GP_API_ENVIRONMENT=TEST \
  embedded-fee-splitting-php
# Open http://localhost:8003
```

Or via docker-compose from the project root:
```bash
docker-compose up php
```

## Troubleshooting

**"Invalid seller selected" (400)**
`seller_id` must match a key in `data/mock-sellers.json`. The payment form populates the dropdown automatically, so manually submitted requests must use exact seller IDs from the file.

**"Missing required fields" (400)**
All of `payment_token`, `billing_zip`, `amount`, and `seller_id` are required. Missing any one will return 400 without hitting GP-API.

**"Payment processing failed" — GP-API error**
Confirm `GP_APP_ID` and `GP_APP_KEY` in `.env` match a valid TEST environment account. Use test card numbers — the TEST environment does not process real cards. Restart `./run.sh` after editing `.env`.

**Card form does not load, or "Could not load the payment form"**
The page calls `POST /get-access-token` first. If it returns 500 with "Could not create the access token", check that `GP_APP_ID` and `GP_APP_KEY` in `.env` are correct for the environment set in `GP_API_ENVIRONMENT`, then check the PHP error log for the SDK error. The app must also have the tokenization permission (`PMT_POST_Create_Single`).

**403 `ACTION_NOT_AUTHORIZED`, code `40212` when submitting the card**
"Permission not enabled to execute action". The GP API app does not have the tokenization permission (`PMT_POST_Create_Single`), so the iframes cannot create the single use token. Use a GP API app that has the permission.

**`composer install` fails**
Requires a patched PHP release (8.2.35+, 8.3.36+, 8.4.27+, or 8.5.12+) and Composer 2.x. Confirm with `php -v` and `composer --version`. Missing extensions `ext-curl` or `ext-json` will cause install failures — install via your OS package manager (e.g., `apt install php8-curl php8-json`).

**Seller payout is negative**
If `platform_fee_rate` is set very high relative to a small amount, payout can go negative after the processing fee is deducted. Validate the fee rate range for API callers; the form enforces 5–25%.
