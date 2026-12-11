# .NET — Embedded Payments Fee Splitting

ASP.NET Core implementation of embedded payments processing with automatic fee splitting using the Global Payments GP-API. The card number, expiry, CVV and card holder name are entered in Global Payments Hosted Fields (iframes), so raw card data never reaches the server. The server creates an access token for the iframes and charges the single use token they return.

## Requirements

- .NET 10.0+
- Global Payments developer account with GP-API credentials

## Project Structure

```
dotnet/
├── Program.cs              # ASP.NET Core minimal API: POST /get-access-token, POST /process-embedded-payments-payment
├── wwwroot/
│   └── index.html          # Payment form frontend (served as static file)
├── Services/
│   ├── SellerManager.cs    # Loads and validates sellers
│   └── SplitCalculator.cs  # Fee split logic
├── Models/
│   ├── Seller.cs           # Seller entity
│   └── SplitDetails.cs     # Fee split result model
├── data/
│   └── mock-sellers.json        # Mock seller registry
├── *.csproj                # GlobalPayments.Api + dotenv.net
├── appsettings.json
├── .env.sample
├── Dockerfile
├── run.sh
├── .devcontainer/
└── .codesandbox/
```

## Setup

**1. Restore dependencies**
```bash
dotnet restore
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
dotnet run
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

Configured once at startup in `Program.cs`:

```csharp
using GlobalPayments.Api;
using GlobalPayments.Api.Entities.Enums;
using dotenv.net;

DotEnv.Load();

ServicesContainer.ConfigureService(new GpApiConfig
{
    AppId = Environment.GetEnvironmentVariable("GP_APP_ID"),
    AppKey = Environment.GetEnvironmentVariable("GP_APP_KEY"),
    Environment = Entities.Enums.Environment.TEST,
    Channel = Channel.CardNotPresent,
    Country = "US"
});
```

The `/get-access-token` endpoint (`ConfigureAccessTokenEndpoint()`) builds a second `GpApiConfig` for the access token:

```csharp
var config = new GpApiConfig
{
    AppId = GetEnvVar("GP_APP_ID"),
    AppKey = GetEnvVar("GP_APP_KEY"),
    Environment = isProduction ? Environment.PRODUCTION : Environment.TEST,
    Channel = Channel.CardNotPresent,
    Country = "US",
    Permissions = new[] { "PMT_POST_Create_Single" },
    SecondsToExpire = 600
};

var accessToken = GpApiService.GenerateTransactionKey(config);
// accessToken.Token is returned to the page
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

Charges the single use token from the Hosted Fields and returns a transaction ID with fee split breakdown. The fields are read from the form (`ReadFormAsync`).

**Request fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `payment_token` | string | yes | Single use token from the Hosted Fields (`paymentReference` in the `token-success` event) |
| `billing_zip` | string | yes | Billing postal code |
| `amount` | string | yes | Amount (minimum `"0.50"`) |
| `seller_id` | string | yes | Seller ID from `data/mock-sellers.json` |
| `platform_fee_rate` | decimal | no | Platform fee % 5–25 (default: env value or `10`) |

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

```csharp
// SplitCalculator logic
decimal processingFee = (amount * 0.029m) + 0.30m;
decimal platformFee   = amount * (platformFeeRate / 100m);
decimal sellerPayout  = amount - processingFee - platformFee;
```

| Component | Formula | Example ($100.00, 10%) |
|-----------|---------|------------------------|
| Processing Fee | `(amount × 2.9%) + $0.30` | $3.20 |
| Platform Fee | `amount × platformFeeRate` | $10.00 |
| Seller Payout | `amount − processingFee − platformFee` | $86.80 |

## Payment Processing Flow

```csharp
// 1. Validate fields and seller
if (!_sellerManager.IsValidSeller(sellerId)) { /* 400 */ }
var seller = _sellerManager.GetSellerById(sellerId);

// 2. Calculate fee split
var calculator = new SplitCalculator(platformFeeRate);
var splitDetails = calculator.CalculateSplit(amount);

// 3. Build CreditCardData from the single use token (no card data on the server)
var card = new CreditCardData
{
    Token = paymentToken
};

// 4. Process charge
var address = new Address { PostalCode = SanitizePostalCode(billingZip) };
var response = await card.Charge(amount)
    .WithAllowDuplicates(true)
    .WithCurrency("USD")
    .WithAddress(address)
    .Execute();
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
docker build -t embedded-fee-splitting-dotnet .
docker run -p 8006:8000 \
  -e ASPNETCORE_URLS=http://+:8000 \
  -e GP_APP_ID=your_app_id \
  -e GP_APP_KEY=your_app_key \
  -e GP_API_ENVIRONMENT=TEST \
  embedded-fee-splitting-dotnet
# Open http://localhost:8006
```

Or via docker-compose from the project root:
```bash
docker-compose up dotnet
```

## Troubleshooting

**"Invalid seller selected" (400)**
`seller_id` must match an entry in `data/mock-sellers.json`. The form populates the seller dropdown automatically, so direct API callers must use exact seller IDs.

**"Missing required fields" (400)**
All of `payment_token`, `billing_zip`, `amount`, and `seller_id` are required. Confirm all fields are included in the request body.

**"Payment processing failed" — GP-API error**
Confirm `GP_APP_ID` and `GP_APP_KEY` in `.env` are valid TEST credentials. The SDK reads environment variables at startup via `DotEnv.Load()` — restart `dotnet run` after editing `.env`. Check the console for the raw error from GP-API.

**Static files not served (index.html 404)**
The frontend is served from `wwwroot/`. Ensure `app.UseStaticFiles()` and `app.UseDefaultFiles()` are both present in `Program.cs` and that `wwwroot/index.html` exists.

**`dotnet run` fails to resolve packages**
Requires .NET 10.0+. Confirm with `dotnet --version`. Run `dotnet restore` to pull fresh packages. If `GlobalPayments.Api` fails, clear the NuGet cache: `dotnet nuget locals all --clear`.

**Card form does not load, or "Could not load the payment form"**
The page calls `POST /get-access-token` first. If it returns 500 with "Could not create the access token", check that `GP_APP_ID` and `GP_APP_KEY` in `.env` are correct for the environment set in `GP_API_ENVIRONMENT`, then check the console for the SDK error. The app must also have the tokenization permission (`PMT_POST_Create_Single`).

**403 `ACTION_NOT_AUTHORIZED`, code `40212` when submitting the card**
"Permission not enabled to execute action". The GP API app does not have the tokenization permission (`PMT_POST_Create_Single`), so the iframes cannot create the single use token. Use a GP API app that has the permission.
