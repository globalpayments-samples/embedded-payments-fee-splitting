# Java — Embedded Payments Fee Splitting

Jakarta EE/Servlet implementation of embedded payments processing with automatic fee splitting using the Global Payments GP-API. The card number, expiry, CVV and card holder name are entered in Global Payments Hosted Fields (iframes), so raw card data never reaches the server. The server creates an access token for the iframes and charges the single use token they return.

## Requirements

- Java 21+
- Maven 3.8+
- Global Payments developer account with GP-API credentials

## Project Structure

```
java/
├── src/
│   └── main/
│       ├── java/com/globalpayments/example/
│       │   ├── AccessTokenServlet.java     # POST /get-access-token
│       │   ├── ProcessPaymentServlet.java  # POST /process-embedded-payments-payment
│       │   ├── services/
│       │   │   ├── SellerManager.java      # Loads and validates sellers
│       │   │   └── SplitCalculator.java    # Fee split logic
│       │   └── models/
│       │       ├── Seller.java             # Seller entity
│       │       └── SplitDetails.java       # Fee split result model
│       └── webapp/
│           ├── index.html                  # Payment form frontend
│           └── WEB-INF/web.xml             # Servlet configuration
├── data/
│   └── mock-sellers.json                        # Mock seller registry
├── pom.xml                                 # com.heartlandpaymentsystems:globalpayments-sdk dependency
├── .env.sample
├── Dockerfile
├── run.sh
├── .devcontainer/
└── .codesandbox/
```

## Setup

**1. Build the project**
```bash
mvn clean package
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
mvn clean package cargo:run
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

Export credentials before running:
```bash
export GP_APP_ID=your_app_id
export GP_APP_KEY=your_app_key
mvn clean package cargo:run
```

## SDK Configuration

Configured at servlet initialization in `ProcessPaymentServlet.java`:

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

`AccessTokenServlet.java` builds a second `GpApiConfig` for the access token:

```java
import com.global.api.entities.gpApi.entities.AccessTokenInfo;
import com.global.api.services.GpApiService;

GpApiConfig config = new GpApiConfig();
config.setAppId(dotenv.get("GP_APP_ID"));
config.setAppKey(dotenv.get("GP_APP_KEY"));
config.setEnvironment(isProduction ? Environment.PRODUCTION : Environment.TEST);
config.setChannel(Channel.CardNotPresent);
config.setCountry("US");
config.setPermissions(new String[] {"PMT_POST_Create_Single"});
config.setSecondsToExpire(600);

AccessTokenInfo accessToken = GpApiService.generateTransactionKey(config);
// accessToken.getAccessToken() is returned to the page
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

Charges the single use token from the Hosted Fields and returns a transaction ID with fee split breakdown.

**Request fields (form parameters, read with `request.getParameter`):**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `payment_token` | string | yes | Single use token from the Hosted Fields (`paymentReference` in the `token-success` event) |
| `billing_zip` | string | yes | Billing postal code |
| `amount` | string | yes | Amount (minimum `"0.50"`) |
| `seller_id` | string | yes | Seller ID from `data/mock-sellers.json` |
| `platform_fee_rate` | double | no | Platform fee % 5–25 (default: env value or `10`) |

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

```java
// SplitCalculator logic
BigDecimal processingFee = amount.multiply(new BigDecimal("0.029"))
    .add(new BigDecimal("0.30"));
BigDecimal platformFee   = amount.multiply(platformFeeRate.divide(new BigDecimal("100")));
BigDecimal sellerPayout  = amount.subtract(processingFee).subtract(platformFee);
```

| Component | Formula | Example ($100.00, 10%) |
|-----------|---------|------------------------|
| Processing Fee | `(amount × 2.9%) + $0.30` | $3.20 |
| Platform Fee | `amount × platformFeeRate` | $10.00 |
| Seller Payout | `amount − processingFee − platformFee` | $86.80 |

## Payment Processing Flow

```java
// 1. Validate fields and seller
if (!sellerManager.isValidSeller(sellerId)) { /* 400 */ }
Seller seller = sellerManager.getSellerById(sellerId);

// 2. Calculate fee split
SplitCalculator calculator = new SplitCalculator(platformFeeRate);
SplitDetails splitDetails = calculator.calculateSplit(amount);

// 3. Build CreditCardData from the single use token (no card data on the server)
CreditCardData card = new CreditCardData();
card.setToken(paymentToken);

// 4. Process charge
Address address = new Address();
address.setPostalCode(sanitizePostalCode(billingZip));

Transaction response = card.charge(amount)
    .withAllowDuplicates(true)
    .withCurrency("USD")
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
docker build -t embedded-fee-splitting-java .
docker run -p 8004:8000 \
  -e GP_APP_ID=your_app_id \
  -e GP_APP_KEY=your_app_key \
  -e GP_API_ENVIRONMENT=TEST \
  embedded-fee-splitting-java
# Open http://localhost:8004
```

Or via docker-compose from the project root:
```bash
docker-compose up java
```

## Troubleshooting

**"Invalid seller selected" (400)**
`seller_id` must match an entry in `data/mock-sellers.json`. The form populates the seller dropdown automatically, so direct API callers must use exact seller IDs from the file.

**"Missing required fields" (400)**
All of `payment_token`, `billing_zip`, `amount`, and `seller_id` are required. Confirm all fields are present in the form request.

**"Payment processing failed" — GP-API error**
Confirm `GP_APP_ID` and `GP_APP_KEY` are exported as shell environment variables before running `mvn clean package cargo:run`. System environment variables take precedence over `.env` values in Java. Use test card numbers, the TEST environment does not process real cards.

**Maven build fails**
Requires Java 21+ and Maven 3.8+. Confirm with `java -version` and `mvn -v`. If the `com.heartlandpaymentsystems:globalpayments-sdk` dependency fails to resolve, run `mvn clean package -U` to force a fresh dependency download.

**Port conflict on startup**
The Cargo plugin runs embedded Tomcat on port 8000. If that port is occupied, stop the conflicting process with `lsof -i :8000` or change `cargo.servlet.port` in `pom.xml`.

**Card form does not load, or "Could not load the payment form"**
The page calls `POST /get-access-token` first. If it returns 500 with "Could not create the access token", check that `GP_APP_ID` and `GP_APP_KEY` in `.env` are correct for the environment set in `GP_API_ENVIRONMENT`, then check the Tomcat console output for the SDK error. The app must also have the tokenization permission (`PMT_POST_Create_Single`).

**403 `ACTION_NOT_AUTHORIZED`, code `40212` when submitting the card**
"Permission not enabled to execute action". The GP API app does not have the tokenization permission (`PMT_POST_Create_Single`), so the iframes cannot create the single use token. Use a GP API app that has the permission.
