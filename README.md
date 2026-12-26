# NabannaMart API

**Backend service for the NabannaMart farm-to-home harvest marketplace.**

This repository contains the Express API, MongoDB data layer, Better Auth configuration, role and verification controls, order lifecycle, SSLCommerz payment integration and Gemini-powered agricultural assistant.

## Project links

| Resource | URL |
|---|---|
| Production application | https://nabanna-mart-client.vercel.app/ |
| Production API health | https://nabannamart-api.onrender.com/api/health |
| Client repository | https://github.com/saaikot/NabannaMart-client |
| Server repository | https://github.com/saaikot/NabannaMart-server |

## Features

- Better Auth authentication with MongoDB persistence and Google OAuth.
- Role-based access for Buyers, Farmer Groups and Administrators.
- Farmer Group verification workflow.
- Crop catalog and harvest batch management.
- Batch search, filtering, sorting and pagination.
- Buyer order creation and operator fulfilment lifecycle.
- SSLCommerz checkout and server-side transaction validation.
- Optional demo-payment mode for classroom evaluation.
- Admin APIs for users, batches, crops, payments and platform metrics.
- Gemini-powered agricultural information assistant.
- Render deployment configuration with an API health-check endpoint.

## Technology stack

- **Runtime:** Node.js (ES modules)
- **API:** Express 5
- **Database:** MongoDB with Mongoose
- **Authentication:** Better Auth, MongoDB adapter and JWT plugin
- **Payments:** SSLCommerz
- **AI:** Google Gemini API
- **Deployment:** Render

## Requirements

- Node.js 20 or newer
- npm
- MongoDB database (MongoDB Atlas recommended)
- Better Auth secret
- Google OAuth credentials if Google sign-in is enabled
- SSLCommerz sandbox credentials for gateway testing
- Gemini API key for the agricultural assistant
- Public HTTPS API origin for deployed authentication and payment callbacks

## Local setup

### 1. Clone and install

```bash
git clone https://github.com/saaikot/NabannaMart-server.git
cd NabannaMart-server
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and replace the placeholders with your local values:

```env
PORT=5000
CLIENT_URL=http://localhost:3001
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-url>/nabannamart?retryWrites=true&w=majority
BETTER_AUTH_SECRET=replace-with-a-secure-random-secret
BETTER_AUTH_URL=http://localhost:5000
ADMIN_EMAIL=admin@example.com
SERVER_PUBLIC_URL=http://localhost:5000
SSLCOMMERZ_STORE_ID=your-sandbox-store-id
SSLCOMMERZ_STORE_PASSWORD=your-sandbox-store-password
SSLCOMMERZ_IS_LIVE=false
ENABLE_DEMO_PAYMENTS=true
GEMINI_API_KEY=your-google-ai-studio-api-key
GEMINI_MODEL=gemini-3.5-flash-lite
GOOGLE_CLIENT_ID=your-google-oauth-client-id
GOOGLE_CLIENT_SECRET=your-google-oauth-client-secret
```

The Google OAuth variables are required only when Google sign-in is enabled. Configure the corresponding authorized redirect URI in Google Cloud:

```text
https://nabannamart-api.onrender.com/api/auth/callback/google
```

For local development, configure the matching callback URI for the local API. Never commit `.env` or real credentials.

### 3. Start the API

```bash
npm run dev
```

The local API uses port 5000 by default. Verify it with:

```text
http://localhost:5000/api/health
```

### 4. Available scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start the API with Nodemon |
| `npm start` | Start the API |
| `npm run seed:crops` | Seed the crop catalog |
| `npm run seed:marketplace` | Seed sample marketplace batches |
| `npm run provision:admin` | Provision the configured existing account as Admin |

The marketplace seed requires at least two verified Farmer Group accounts. Register and verify those accounts through the application before running the seed command.

## Environment variable reference

| Variable | Purpose |
|---|---|
| `PORT` | API port; defaults to 5000 locally |
| `CLIENT_URL` | Allowed frontend origin |
| `MONGODB_URI` | MongoDB connection string |
| `BETTER_AUTH_SECRET` | Private Better Auth signing/encryption secret |
| `BETTER_AUTH_URL` | Base URL of the API used by Better Auth |
| `ADMIN_EMAIL` | Email of the already-registered account used by the local admin provisioning script |
| `SERVER_PUBLIC_URL` | Public API origin used for gateway callbacks |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret |
| `SSLCOMMERZ_STORE_ID` | SSLCommerz merchant store ID |
| `SSLCOMMERZ_STORE_PASSWORD` | SSLCommerz merchant store password |
| `SSLCOMMERZ_IS_LIVE` | Keep `false` for sandbox testing |
| `ENABLE_DEMO_PAYMENTS` | Enables the clearly labelled payment simulation when set to `true` |
| `GEMINI_API_KEY` | Private Google AI Studio API key |
| `GEMINI_MODEL` | Gemini model configured for the API key |

## API route overview

### Health and marketplace

| Method | Endpoint | Access |
|---|---|---|
| GET | `/api/health` | Public |
| GET | `/api/crops` | Public |
| GET | `/api/batches` | Public |
| GET | `/api/batches/:id` | Public |
| POST | `/api/batches` | Verified Farmer Group |
| GET | `/api/batches/mine` | Verified Farmer Group |
| PATCH | `/api/batches/:id` | Owning Farmer Group |
| PATCH | `/api/batches/:id/status` | Owning Farmer Group |
| DELETE | `/api/batches/:id` | Owning Farmer Group, subject to order protections |

### Orders and payments

| Method | Endpoint | Access |
|---|---|---|
| POST | `/api/orders` | Buyer |
| GET | `/api/orders/my` | Buyer |
| GET | `/api/orders/operator` | Farmer Group |
| PATCH | `/api/orders/:id/status` | Owning Farmer Group |
| GET | `/api/payments/my` | Authenticated Buyer |
| POST | `/api/payments/initiate` | Buyer |
| POST | `/api/payments/demo` | Buyer; demo mode must be enabled |
| POST | `/api/payments/success` | Gateway callback |
| POST | `/api/payments/fail` | Gateway callback |
| POST | `/api/payments/cancel` | Gateway callback |
| POST | `/api/payments/ipn` | Gateway notification |

### Administration and AI

| Method | Endpoint | Access |
|---|---|---|
| GET | `/api/admin/overview` | Admin |
| GET | `/api/admin/batches` | Admin |
| GET, POST | `/api/admin/crops` | Admin |
| PATCH, DELETE | `/api/admin/crops/:id` | Admin |
| GET | `/api/admin/users` | Admin |
| PATCH | `/api/admin/users/:id/verify` | Admin |
| GET | `/api/admin/payments` | Admin |
| GET | `/api/admin/operators` | Admin |
| PATCH | `/api/admin/operators/:id/verify` | Admin |
| POST | `/api/ai/assistant` | Authenticated user |

Authentication endpoints are handled by Better Auth under `/api/auth`.

## Order and payment lifecycle

The API is authoritative for order amounts and payment state. The client does not choose the final payable amount or directly mark an order as paid.

- The server calculates the order total using the saved batch price, quantity and delivery charge.
- Minimum order quantity is enforced by the API.
- Inventory is reserved only after payment validation succeeds.
- Successful gateway notifications are validated server-side with SSLCommerz.
- Transaction identifiers, order references, amount and currency are checked during payment verification.
- Duplicate payment attempts and invalid order-state transitions are guarded.
- Order fulfilment is managed through the supported lifecycle by the owning Farmer Group.
- Cancelling a paid order marks it `refund_pending` for manual refund review. This application status does not issue an automatic SSLCommerz refund.

### Demo payment mode

Demo payments are intended only for classroom evaluation when gateway credentials are unavailable. Set `ENABLE_DEMO_PAYMENTS=true` on the API and `NEXT_PUBLIC_ENABLE_DEMO_PAYMENTS=true` on the client. The API still checks the authenticated Buyer, order ownership, order state and stored order amount. Demo payment does not contact SSLCommerz and does not charge real money. Disable it outside demonstrations.

## AI assistant

The Gemini API key is accessed only by the server. The assistant provides general agricultural information and should not be treated as a substitute for local agricultural extension services, particularly for crop disease diagnosis or pesticide decisions.

## Deployment (Render)

A Render Blueprint is included in `render.yaml`.

1. Import this repository into Render and create the web service from the Blueprint.
2. Configure the private environment variables in the Render dashboard.
3. Set `BETTER_AUTH_URL` and `SERVER_PUBLIC_URL` to the deployed API HTTPS origin.
4. Set `CLIENT_URL` to the exact production Vercel origin.
5. Configure Google OAuth credentials and the production callback URI when Google sign-in is enabled.
6. Keep `SSLCOMMERZ_IS_LIVE=false` while using sandbox credentials.
7. Confirm that `/api/health` returns a successful response.
8. Test authentication, role-protected routes, order processing and payment callbacks before submission.

Production API health endpoint: https://nabannamart-api.onrender.com/api/health

## Security practices

- Never commit `.env`, credentials, tokens or private evaluator account details.
- Keep all private integration credentials on the server.
- Use HTTPS for deployed authentication and payment callback URLs.
- Keep SSLCommerz in sandbox mode until live merchant access is explicitly configured.
- Do not treat `refund_pending` as proof of a completed refund.
- Review role and ownership permissions before changing protected API behavior.

## Related repository

The Next.js frontend and user-facing marketplace are maintained in the [NabannaMart client repository](https://github.com/saaikot/NabannaMart-client).
