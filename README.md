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
| `ENABLE_DEMO_PAYMENTS` | Set to `true` only for a clearly labelled classroom/demo payment simulation; no money is charged |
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
- `PATCH /api/batches/:id` — operator edits an owned open batch, including minimum order and delivery charge
- `PATCH /api/batches/:id/status` — operator dispatches, delivers or cancels an owned batch and updates its related orders
- `DELETE /api/batches/:id` — operator deletes an owned batch only when it has no paid or reserved orders
- `POST /api/orders` — Buyer places an order; the server enforces minimum quantity and calculates item total plus delivery charge. Stock is reserved only after payment validation.
- `GET /api/orders/my` — Buyer order history
- `GET /api/payments/my` — authenticated Buyer payment history
- `GET /api/orders/operator` — operator order queue
- `PATCH /api/orders/:id/status` — operator updates an owned order
- `POST /api/payments/initiate` — authenticated Buyer starts SSLCommerz checkout
- `POST /api/payments/demo` — authenticated Buyer simulates payment when `ENABLE_DEMO_PAYMENTS=true`
- `POST /api/payments/success`, `/fail`, `/cancel`, `/ipn` — gateway callbacks
- `GET /api/admin/overview` — Admin analytics
- `GET /api/admin/batches` — Admin-only, read-only, searchable and status-filtered view of all harvest batches with pagination
- `GET/POST /api/admin/crops`, `PATCH/DELETE /api/admin/crops/:id` — Admin crop catalog management; deletion is blocked when batches use a crop
- `GET /api/admin/users` and `PATCH /api/admin/users/:id/verify` — Admin user listing and Farmer Group verification management
- `GET /api/admin/payments` — Admin transaction history and valid revenue summary
- `GET /api/admin/operators` and `PATCH /api/admin/operators/:id/verify` — operator verification
- `POST /api/ai/assistant` — authenticated Gemini agricultural information assistant

## Payment safety and order lifecycle

The browser never sets the order amount or marks an order paid. The server calculates each order as quantity multiplied by the saved unit price plus the saved flat delivery charge. It enforces the batch minimum order quantity, creates a unique transaction, validates successful transactions directly with SSLCommerz, and checks transaction ID, validation ID, order reference, amount and currency. New orders do not reserve inventory until payment validation succeeds; inventory reservation is atomic and guarded by available quantity. Risk-flagged transactions remain under review. Configure the IPN URL in the SSLCommerz merchant panel. Use sandbox credentials until all callback and duplicate-notification tests pass.

A paid order cannot be paid again. A cancelled order is terminal and cannot be reused for another purchase; the Buyer must place a new order. Cancelling a paid order changes its payment status to `refund_pending` for manual refund review and restores the reserved batch stock. `refund_pending` is an application tracking state only: this implementation does not issue an actual SSLCommerz refund. Complete any refund manually through the merchant process and update the record according to the project's operational procedure.

### Demo payment mode

For evaluation when merchant sandbox credentials are unavailable, set `ENABLE_DEMO_PAYMENTS=true` on the server and `NEXT_PUBLIC_ENABLE_DEMO_PAYMENTS=true` on the client, then restart/rebuild both apps. The Buyer can use the clearly labelled Demo pay action. The server still checks the authenticated Buyer, order ownership, order state and stored order amount before marking the order paid. This is a simulation only: it does not contact SSLCommerz and no money is charged. Keep the flag disabled outside demonstrations. Real gateway verification still requires SSLCommerz sandbox credentials and public HTTPS callbacks.

## AI safety

The Gemini API key is read only by the server. The assistant provides general agricultural information and does not replace local agricultural extension advice, especially for crop disease and pesticide decisions.

## Deployment

A Render Blueprint is provided in `render.yaml`. Import this server repository into Render and create the web service from the blueprint. Configure the private environment values in the Render dashboard; do not put secrets in the YAML or GitHub.

Deployment order:

1. Deploy the API on Render and wait for `/api/health` to return success.
2. Set `BETTER_AUTH_URL` and `SERVER_PUBLIC_URL` to the deployed API HTTPS origin.
3. Deploy the client on Vercel with `NEXT_PUBLIC_API_URL` set to the deployed API origin and `NEXT_PUBLIC_ENABLE_DEMO_PAYMENTS=true` only for classroom demo mode.
4. Update the API's `CLIENT_URL` to the Vercel production origin, then redeploy the API.
5. Add the production client origin to Better Auth trusted origins and verify CORS, authentication, private-route refresh and payment callbacks.
6. Use SSLCommerz sandbox credentials and keep `SSLCOMMERZ_IS_LIVE=false` for evaluation.

Production API health endpoint: https://nabannamart-api.onrender.com/api/health. Production client: https://nabanna-mart-client.vercel.app/. Confirm both are healthy after the latest deployment before submission.

## Dependencies

Runtime packages: `@better-auth/mongo-adapter`, `better-auth`, `cors`, `dotenv`, `express`, `jose`, and `mongoose`. Development package: `nodemon`.

## Verification status

A feature is not considered production-verified until it has been tested with the configured database and external service credentials. Run syntax checks, client lint/build, and end-to-end Buyer, Operator and Admin tests before deployment.
