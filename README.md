# NabannaMart API

Express and MongoDB API for the NabannaMart harvest pre-order marketplace.

## Requirements

- Node.js 20 or newer
- npm
- MongoDB Atlas database
- Better Auth configuration
- Public HTTPS API URL for SSLCommerz callbacks
- SSLCommerz sandbox merchant credentials for payment testing
- Google AI Studio Gemini API key for the agricultural assistant

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in private values. Never commit `.env`.

3. Start the development server:

   ```bash
   npm run dev
   ```

4. Check `GET /api/health`.

## Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | Express port (default 5000) |
| `CLIENT_URL` | Frontend origin |
| `MONGODB_URI` | MongoDB Atlas connection string |
| `BETTER_AUTH_SECRET` | Better Auth secret |
| `BETTER_AUTH_URL` | Public API origin used by Better Auth |
| `ADMIN_EMAIL` | Email of the already-registered account to promote with the local admin script |
| `SERVER_PUBLIC_URL` | Public HTTPS API origin used for SSLCommerz callbacks |
| `SSLCOMMERZ_STORE_ID` | SSLCommerz sandbox/live store ID |
| `SSLCOMMERZ_STORE_PASSWORD` | SSLCommerz sandbox/live store password |
| `SSLCOMMERZ_IS_LIVE` | Set to `true` only for approved production credentials; otherwise keep `false` |
| `GEMINI_API_KEY` | Google AI Studio API key; server-side only |
| `GEMINI_MODEL` | Gemini model name enabled for the API key |

## Seed data

Run the crop catalog seed:

```bash
npm run seed:crops
```

Register and verify at least two Farmer Group accounts through the application, then seed sample listings:

```bash
npm run seed:marketplace
```

The marketplace seed is repeatable and upserts twelve sample batches with available, sold-out and expired states. It requires at least two verified operator accounts.

## Main API routes

- `GET /api/health` — health check
- `GET /api/crops` — public crop catalog
- `GET /api/batches` — searchable, filterable, sortable batches with nine-item pagination
- `GET /api/batches/:id` — batch details
- `POST /api/batches` — verified operator creates a batch
- `GET /api/batches/mine` — operator's batches
- `PATCH /api/batches/:id` — operator edits an owned batch
- `POST /api/orders` — Buyer places an order and reserves stock atomically
- `GET /api/orders/my` — Buyer order history
- `GET /api/orders/operator` — operator order queue
- `PATCH /api/orders/:id/status` — operator updates an owned order
- `POST /api/payments/initiate` — authenticated Buyer starts SSLCommerz checkout
- `POST /api/payments/success`, `/fail`, `/cancel`, `/ipn` — gateway callbacks
- `GET /api/admin/overview` — Admin analytics
- `GET /api/admin/operators` and `PATCH /api/admin/operators/:id/verify` — operator verification
- `POST /api/ai/assistant` — authenticated Gemini agricultural assistant

## Payment safety

The browser never sets the order amount or marks an order paid. The server reads the saved order, creates a unique transaction, validates successful transactions directly with SSLCommerz, and checks transaction ID, validation ID, order reference, amount and currency. Risk-flagged transactions remain under review. Configure the IPN URL in the SSLCommerz merchant panel. Use sandbox credentials until all callback and duplicate-notification tests pass.

## AI safety

The Gemini API key is read only by the server. The assistant provides general agricultural information and does not replace local agricultural extension advice, especially for crop disease and pesticide decisions.

## Verification status

A feature is not considered production-verified until it has been tested with the configured database and external service credentials. Run syntax checks, client lint/build, and end-to-end Buyer, Operator and Admin tests before deployment.
