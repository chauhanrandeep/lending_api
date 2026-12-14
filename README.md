# Lending API

Lending API written against coding challenge from Thomas Park.

An API that accepts loan applications and returns a commission quote. This project contains the API specification, a mock backend for local development, and a web page for creating and viewing quotes.

The mock is for development only. It keeps quotes in memory, and its commission rates are made up.

## Project files

| File | Purpose |
|---|---|
| [openapi.yaml](openapi.yaml) | The API specification (OpenAPI 3.0.3). |
| [mock-server.js](mock-server.js) | Mock backend that follows the specification and also serves the web page. |
| [index.html](index.html) | Web page for creating quotes, viewing errors and listing quotes. |
| [tests/](tests/) | Playwright tests for the mock API and the web page. |
| [playwright.config.js](playwright.config.js) | Test settings. |

## Getting started

You need [Node.js](https://nodejs.org) 18 or later. There are no packages to install unless you want to run the [tests](#tests).

1. Start the server from the project folder:

   ```bash
   node mock-server.js
   ```

2. Open <http://localhost:8080>.
3. Enter `demo-key` as the API key.

Press `Ctrl+C` to stop the server. Stopping it clears all quotes.

### Settings

Set these as environment variables when starting the server:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Port the server listens on. |
| `API_KEY` | `demo-key` | Key that requests must send. |
| `SERVER_ERROR_RATE` | `0.3` | Share of valid applications that fail with a 500 error, from `0` to `1`. |

```bash
API_KEY=my-key node mock-server.js
```

If you change `PORT`, also change `api-base-url` near the top of `index.html` to match.

## API

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/lending/applications` | Submit a loan application and get a quote. |
| `GET` | `/v1/lending/applications` | List all quotes. The mock returns the newest first. |

Every request needs the API key in an `api-key` header.

To view the specification as interactive documentation, open `openapi.yaml` in [Swagger Editor](https://editor.swagger.io) or an OpenAPI extension for your code editor.

### Submit an application

```bash
curl -X POST http://localhost:8080/v1/lending/applications \
  -H 'api-key: demo-key' \
  -H 'Content-Type: application/json' \
  -d '{"loanAmount": 25000, "loanTermInMonths": 36, "riskBand": "MEDIUM"}'
```

All three fields are required, and no others are allowed:

| Field | Rule |
|---|---|
| `loanAmount` | Number from 100 to 1,000,000 (dollars), with at most two decimal places. |
| `loanTermInMonths` | Integer from 3 to 360. |
| `riskBand` | `LOW`, `MEDIUM` or `HIGH`. |

A successful request returns `201`:

```json
{
  "quoteId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "commissionRate": 2.5,
  "totalCommission": 625,
  "status": "PROCESSING"
}
```

`status` is always `PROCESSING` or `APPROVED` for a successful request. The mock picks one at random. `commissionRate` is a percentage, and `totalCommission` is that percentage of the loan amount. The loan term does not affect the mock's commission. The mock uses these rates:

| Risk band | Rate |
|---|---|
| `LOW` | 1.5% |
| `MEDIUM` | 2.5% |
| `HIGH` | 3.5% |

### Retrieve quotes

```bash
curl -H 'api-key: demo-key' http://localhost:8080/v1/lending/applications
```

```json
{
  "quotes": [
    {
      "quoteId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
      "loanAmount": 25000,
      "loanTermInMonths": 36,
      "riskBand": "MEDIUM",
      "commissionRate": 2.5,
      "totalCommission": 625,
      "status": "PROCESSING"
    }
  ]
}
```

### Statuses

| Status | Meaning |
|---|---|
| `REJECTED` | Validation error for Bad Request or Verification Error from backend |
| `ACCEPTED` | Quote accepted from User |
| `SUBMITTED` | Quote submitted for Approval |
| `PROCESSING` | Quote processing with Business |
| `APPROVED` | Verification completed from Business |

The mock never changes a quote's status after creating it.

When submitting an application, the possible statuses depend on the result:

| Result | Status | `quoteId` | Added to the quote list |
|---|---|---|---|
| 201 | `PROCESSING` or `APPROVED` | Returned | Yes |
| 4xx | `REJECTED` | Not returned | No |
| 5xx | `ACCEPTED`, `SUBMITTED` or `PROCESSING` | Returned | Yes, without a commission |

### Errors

An error when submitting an application looks like this:

```json
{
  "code": 4000,
  "status": "REJECTED",
  "description": "loanTermInMonths must be an integer from 3 to 360"
}
```

Errors from the `GET` endpoint contain only `code` and `description`.

| HTTP status | Code | Cause |
|---|---|---|
| 400 | `4000` | The application is malformed or fails validation. |
| 401 | `4010` | The `api-key` header is missing or invalid. |
| 404 | `4041` | The endpoint does not exist (mock only). |
| 500 | `5000` | Unexpected error while calculating the commission. |
| 500 | `5001` | Unexpected error while retrieving quotes (never returned by the mock). |

## Simulated failures

So that clients can be tested against server errors, the mock fails some valid applications on purpose:

- Each valid application has a 30% chance of returning a 500 error. To change this, set `SERVER_ERROR_RATE` when starting the server. For example, `SERVER_ERROR_RATE=0 node mock-server.js` turns random failures off.
- A `loanAmount` of exactly `500` always returns a 500 error.

The status of each failure is picked at random from `ACCEPTED`, `SUBMITTED` and `PROCESSING`.

## Web page

The page has three sections:

- **New quote:** submits an application. The form does not check the API's limits on amount and term, so you can use it to see the API's validation errors.
- **Errors:** shows the description, code, status, quote ID and HTTP status of the latest error.
- **Submitted quotes:** lists all quotes. Values that a failed application does not have are shown as "—".

The API key is kept in the browser tab's session storage, so it is forgotten when the tab is closed.

## Tests

The tests use [Playwright](https://playwright.dev). They need Node.js 20 or later, and Google Chrome for the web page tests.

```bash
npm install
npm test
```

| Command | Purpose |
|---|---|
| `npm test` | Run all tests. |
| `npm test -- --project=api` | Run only the API tests, which do not need a browser. |
| `npm test -- --project=page` | Run only the web page tests. |
| `npm run test:ui` | Run and debug tests in Playwright's interactive window. |
| `npm run test:report` | Open the report from the last run. |

Each test starts its own mock server on port 8100 or above and stops it afterwards, so you do not need to start one, and a server already running on port 8080 is not affected. Random failures are turned off in the tests, except in the one that checks the default rate.

The tests always use the mock, even if `api-base-url` in `index.html` points to a real API.

## Using a real API

The production address in `openapi.yaml` (`https://api.example.com`) is a placeholder. To point the page at a real API, change `api-base-url` in `index.html`. If the page is hosted on a different address from the API, the API must allow cross-origin requests from it, including the `api-key` and `content-type` headers.
