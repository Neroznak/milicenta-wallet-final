# Wallet

NestJS, GraphQL, Prisma and PostgreSQL wallet. Created with **Use this template** from `hopeinframeworks/template-319`, using Git SHA-256 (not a fork).

## Run

Requires Docker Engine/Desktop with Compose v2. No local Node.js, database or `.env` file is needed for the container launch.

```sh
docker compose up
# or: make up
```

Compose builds the images, starts PostgreSQL, runs migrations once, then starts **two application replicas** behind nginx. The API is at `http://localhost:3917/graphql`; readiness is at `http://localhost:3917/health`. The health response identifies the serving replica. The database and application ports are internal; only nginx binds to loopback.

Local example authentication: `Authorization: Bearer local-wallet-demo-token`. Every GraphQL request requires this header. This is a trusted service API, not an end-user identity system: the token authorizes access to all wallets. The supplied token/password are public local-development defaults. For another environment, set independent strong `API_TOKEN` (at least 16 characters) and URI-safe `POSTGRES_PASSWORD`, terminate TLS, manage secrets and backups, and configure trusted network access. No external deployment is part of this assignment.

Optional: copy `.env.example` to `.env` to override the token, password and host `PORT`. `DATABASE_URL` is used by local Prisma commands; Compose sets its own internal database URL.

```sh
docker compose down       # stops the stack, preserves database volume
docker compose up -d      # starts it again, preserving all data
```

Database migrations include the original fixtures and are applied only once per database. Startup never drops tables or volumes. The initial data contains dates through December 2026; all fixture rows participate in the all-time balance, without filtering by the current clock.

## Query

Send POST requests with `Content-Type: application/json` and the authorization header above.

```graphql
query {
  user(name: "Alice") {
    name
    accounts {
      currency
      balance
      available
      transactions { amount createdAt }
    }
    monthlyStats {
      month
      income
      expense
      count
    }
  }
}
```

Names match exactly and case-sensitively. Unknown users return `null`; users without accounts return empty lists. Accounts also expose `id` for mutation inputs. Add `currency` to `monthlyStats` to distinguish rows for different currencies in the same month.

Error messages are in Russian; error codes and GraphQL field names remain stable.

Money inputs and outputs are decimal **strings**, for example `"0.10"`; no binary floating point arithmetic is used. Inputs support up to 16 integer digits and two fractional digits. Zero, negative and over-precision mutation amounts are rejected.

- `balance`: incoming minus outgoing `COMPLETED` movements. Failed and held movements do not change it.
- `available`: balance minus unresolved outgoing holds. A direct, same-direction `COMPLETED` or `FAILED` child closes the whole hold. A partial capture releases its unspent remainder. Incoming holds never increase available funds. Matching an amount or timestamp does not link unrelated rows.
- `transactions`: completed movements only; amount is signed relative to this account. Includes internal transfers, captures and refunds exactly once per affected account. Ordered by timestamp and then ID. Returns the latest 100 movements by default; `transactions(first: 1000)` supports up to 1000. Balances and stats always cover the full history, regardless of this history limit.
- `monthlyStats`: separate `(UTC calendar month, currency)` rows, ordered by month then currency. Only completed movements crossing the user's account boundary count. Transfers between the user's own accounts are excluded. Transfers to other users count as expense/income for the sender/receiver. Refunds count as incoming cash flow in their actual month, and reversals of refunds as outgoing cash flow; earlier months are not rewritten. `count` is the number of these external completed movements, including refunds and their reversals. Months without such movements are omitted.

## Mutations

```graphql
mutation {
  deposit(input: {
    accountId: 101, amount: "10.00", idempotencyKey: "example-deposit-1"
  }) { id amount createdAt }
}
```

```graphql
mutation {
  withdraw(input: {
    accountId: 101, amount: "5.00", idempotencyKey: "example-withdraw-1"
  }) { id amount createdAt }
}
```

```graphql
mutation {
  transfer(input: {
    fromAccountId: 101, toAccountId: 201,
    amount: "5.00", idempotencyKey: "example-transfer-1"
  }) { id amount createdAt }
}
```

Mutation responses contain the positive operation amount; account history supplies its direction. Transfers require different accounts in the same currency. Insufficient **available** funds, absent accounts and invalid parameters produce explicit errors. These operations complete immediately; creating or managing holds/refunds is outside the requested mutation scope.

An idempotency key is globally unique for this API, contains 1 to 128 ASCII letters/digits or `._:-`, and is stored indefinitely. Repeating the same normalized operation returns the original ID, amount and timestamp. Reusing the key with other parameters fails with `IDEMPOTENCY_CONFLICT`. A failed database transaction leaves no key or movement; the same request can be retried. Account locks and key uniqueness live in PostgreSQL and work across both replicas. No sticky sessions or process-local caches are required.

## Checks

For local development, use Node.js 22.23.2 or newer compatible Node 22:

```sh
npm ci
npm run lint
npm test                    # builds and runs money scalar tests
npm run test:integration    # requires the Compose stack above
```

Integration checks use the real API, both replicas and PostgreSQL. They create uniquely named disposable wallets, check seed balances/statistics, exact decimals, input validation, holds, concurrent withdrawals, repeated keys, opposing transfers, consistent reads and rollback after an injected database failure. Cleanup removes only their own rows. Run on a local test database, not on a live deployment.

## Recorded fixture responses

The responses below are captured from the running GraphQL API using the exact assignment query, changing only the user name. They describe the original fixture data before example mutations. Different currencies can share a month; selecting `monthlyStats.currency` is recommended for real clients.

### Alice

```json
{
  "data": {
    "user": {
      "name": "Alice",
      "accounts": [
        {
          "currency": "USD",
          "balance": "5723.68",
          "available": "5423.68",
          "transactions": [
            {
              "amount": "2500.10",
              "createdAt": "2025-12-15T09:00:00.000Z"
            },
            {
              "amount": "0.10",
              "createdAt": "2026-01-02T10:00:00.000Z"
            },
            {
              "amount": "0.20",
              "createdAt": "2026-01-02T10:05:00.000Z"
            },
            {
              "amount": "-45.67",
              "createdAt": "2026-01-06T03:00:00.000Z"
            },
            {
              "amount": "-1000.00",
              "createdAt": "2026-01-10T12:00:00.000Z"
            },
            {
              "amount": "2500.10",
              "createdAt": "2026-01-15T09:00:00.000Z"
            },
            {
              "amount": "-199.99",
              "createdAt": "2026-01-20T14:00:00.000Z"
            },
            {
              "amount": "50.00",
              "createdAt": "2026-01-25T11:00:00.000Z"
            },
            {
              "amount": "-20.00",
              "createdAt": "2026-01-31T23:59:59.999Z"
            },
            {
              "amount": "0.30",
              "createdAt": "2026-02-01T00:00:00.000Z"
            },
            {
              "amount": "-12.34",
              "createdAt": "2026-02-01T04:30:00.000Z"
            },
            {
              "amount": "49.99",
              "createdAt": "2026-02-03T11:00:00.000Z"
            },
            {
              "amount": "-33.33",
              "createdAt": "2026-02-10T10:00:00.000Z"
            },
            {
              "amount": "-33.33",
              "createdAt": "2026-02-11T10:00:00.000Z"
            },
            {
              "amount": "-33.33",
              "createdAt": "2026-02-12T10:00:00.000Z"
            },
            {
              "amount": "75.25",
              "createdAt": "2026-02-15T10:00:00.000Z"
            },
            {
              "amount": "-1100.00",
              "createdAt": "2026-02-20T12:00:00.000Z"
            },
            {
              "amount": "100.00",
              "createdAt": "2026-02-28T22:00:00.000Z"
            },
            {
              "amount": "-64.50",
              "createdAt": "2026-03-07T10:00:00.000Z"
            },
            {
              "amount": "2500.10",
              "createdAt": "2026-03-12T09:00:00.000Z"
            },
            {
              "amount": "500.00",
              "createdAt": "2026-03-20T12:00:00.000Z"
            },
            {
              "amount": "-9.97",
              "createdAt": "2026-12-01T08:00:00.000Z"
            }
          ]
        },
        {
          "currency": "USD",
          "balance": "501.23",
          "available": "301.23",
          "transactions": [
            {
              "amount": "1000.00",
              "createdAt": "2026-01-10T12:00:00.000Z"
            },
            {
              "amount": "1.23",
              "createdAt": "2026-02-01T00:00:01.000Z"
            },
            {
              "amount": "-500.00",
              "createdAt": "2026-03-20T12:00:00.000Z"
            }
          ]
        },
        {
          "currency": "EUR",
          "balance": "972.62",
          "available": "972.62",
          "transactions": [
            {
              "amount": "1012.00",
              "createdAt": "2026-02-20T12:00:00.000Z"
            },
            {
              "amount": "-19.99",
              "createdAt": "2026-02-22T10:00:00.000Z"
            },
            {
              "amount": "-19.99",
              "createdAt": "2026-02-23T10:00:00.000Z"
            },
            {
              "amount": "-19.99",
              "createdAt": "2026-02-24T10:00:00.000Z"
            },
            {
              "amount": "19.99",
              "createdAt": "2026-03-03T10:00:00.000Z"
            },
            {
              "amount": "0.70",
              "createdAt": "2026-03-25T10:00:00.000Z"
            },
            {
              "amount": "-0.10",
              "createdAt": "2026-03-26T10:00:00.000Z"
            }
          ]
        },
        {
          "currency": "GBP",
          "balance": "0.00",
          "available": "0.00",
          "transactions": []
        }
      ],
      "monthlyStats": [
        {
          "month": "2025-12",
          "income": "2500.10",
          "expense": "0.00",
          "count": 1
        },
        {
          "month": "2026-01",
          "income": "2550.40",
          "expense": "265.66",
          "count": 7
        },
        {
          "month": "2026-02",
          "income": "1012.00",
          "expense": "59.97",
          "count": 4
        },
        {
          "month": "2026-02",
          "income": "226.77",
          "expense": "1212.33",
          "count": 10
        },
        {
          "month": "2026-03",
          "income": "20.69",
          "expense": "0.10",
          "count": 3
        },
        {
          "month": "2026-03",
          "income": "2500.10",
          "expense": "64.50",
          "count": 2
        },
        {
          "month": "2026-12",
          "income": "0.00",
          "expense": "9.97",
          "count": 1
        }
      ]
    }
  }
}
```

### Bob

```json
{
  "data": {
    "user": {
      "name": "Bob",
      "accounts": [
        {
          "currency": "USD",
          "balance": "620.57",
          "available": "560.57",
          "transactions": [
            {
              "amount": "1800.00",
              "createdAt": "2026-01-15T09:00:00.000Z"
            },
            {
              "amount": "-250.00",
              "createdAt": "2026-01-20T10:00:00.000Z"
            },
            {
              "amount": "125.00",
              "createdAt": "2026-02-02T10:00:00.000Z"
            },
            {
              "amount": "-75.25",
              "createdAt": "2026-02-15T10:00:00.000Z"
            },
            {
              "amount": "-500.00",
              "createdAt": "2026-02-18T12:00:00.000Z"
            },
            {
              "amount": "-88.88",
              "createdAt": "2026-03-01T07:59:59.999Z"
            },
            {
              "amount": "-400.00",
              "createdAt": "2026-03-10T10:00:00.000Z"
            },
            {
              "amount": "-0.10",
              "createdAt": "2026-03-15T10:00:00.000Z"
            },
            {
              "amount": "-0.10",
              "createdAt": "2026-03-16T10:00:00.000Z"
            },
            {
              "amount": "-0.10",
              "createdAt": "2026-03-17T10:00:00.000Z"
            },
            {
              "amount": "10.00",
              "createdAt": "2026-03-19T10:00:00.000Z"
            },
            {
              "amount": "400.00",
              "createdAt": "2026-04-05T10:00:00.000Z"
            },
            {
              "amount": "-400.00",
              "createdAt": "2026-04-20T10:00:00.000Z"
            }
          ]
        },
        {
          "currency": "EUR",
          "balance": "309.40",
          "available": "309.40",
          "transactions": [
            {
              "amount": "460.00",
              "createdAt": "2026-02-18T12:00:00.000Z"
            },
            {
              "amount": "-200.00",
              "createdAt": "2026-02-19T10:00:00.000Z"
            },
            {
              "amount": "50.00",
              "createdAt": "2026-03-01T10:00:00.000Z"
            },
            {
              "amount": "-0.70",
              "createdAt": "2026-03-25T10:00:00.000Z"
            },
            {
              "amount": "0.10",
              "createdAt": "2026-03-26T10:00:00.000Z"
            }
          ]
        },
        {
          "currency": "EUR",
          "balance": "150.00",
          "available": "116.67",
          "transactions": [
            {
              "amount": "200.00",
              "createdAt": "2026-02-19T10:00:00.000Z"
            },
            {
              "amount": "-50.00",
              "createdAt": "2026-03-01T10:00:00.000Z"
            }
          ]
        }
      ],
      "monthlyStats": [
        {
          "month": "2026-01",
          "income": "1800.00",
          "expense": "250.00",
          "count": 2
        },
        {
          "month": "2026-02",
          "income": "460.00",
          "expense": "0.00",
          "count": 1
        },
        {
          "month": "2026-02",
          "income": "125.00",
          "expense": "575.25",
          "count": 3
        },
        {
          "month": "2026-03",
          "income": "0.10",
          "expense": "0.70",
          "count": 2
        },
        {
          "month": "2026-03",
          "income": "10.00",
          "expense": "489.18",
          "count": 6
        },
        {
          "month": "2026-04",
          "income": "400.00",
          "expense": "400.00",
          "count": 2
        }
      ]
    }
  }
}
```

### Charlie

```json
{
  "data": {
    "user": {
      "name": "Charlie",
      "accounts": [
        {
          "currency": "USD",
          "balance": "1047.23",
          "available": "1047.23",
          "transactions": [
            {
              "amount": "1000.00",
              "createdAt": "2026-01-01T01:00:00.000Z"
            },
            {
              "amount": "250.00",
              "createdAt": "2026-01-20T10:00:00.000Z"
            },
            {
              "amount": "-77.77",
              "createdAt": "2026-01-22T10:00:00.000Z"
            },
            {
              "amount": "-125.00",
              "createdAt": "2026-02-02T10:00:00.000Z"
            },
            {
              "amount": "-120.00",
              "createdAt": "2026-02-06T10:00:00.000Z"
            },
            {
              "amount": "120.00",
              "createdAt": "2026-03-02T10:00:00.000Z"
            }
          ]
        },
        {
          "currency": "GBP",
          "balance": "0.00",
          "available": "0.00",
          "transactions": []
        }
      ],
      "monthlyStats": [
        {
          "month": "2026-01",
          "income": "1250.00",
          "expense": "77.77",
          "count": 3
        },
        {
          "month": "2026-02",
          "income": "0.00",
          "expense": "245.00",
          "count": 2
        },
        {
          "month": "2026-03",
          "income": "120.00",
          "expense": "0.00",
          "count": 1
        }
      ]
    }
  }
}
```


## Verification

Local checks passed for:

- a clean dependency install, TypeScript build, lint and two money scalar tests;
- 13 integration scenarios against PostgreSQL and two application replicas;
- startup with an empty database, migration order and requests reaching both replicas;
- concurrent withdrawals, opposing transfers, duplicate requests and rollback after a database failure;
- preserving balances and idempotency results after a full Compose restart.

The fixture responses above were also compared with the running API. The commands to repeat the automated checks are in [Checks](#checks).

`npm audit --omit=dev` reported no vulnerabilities. The development dependency tree has two low-severity advisory entries associated with Nest CLI/minimatch; neither is in the runtime image.

CI and external production deployment were not checked. The repository is private; a reviewer needs access to open it.
