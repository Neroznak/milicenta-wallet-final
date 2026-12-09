# Decisions

## Money type

I store amounts as PostgreSQL `NUMERIC(18,2)` and use Prisma Decimal for calculations. The GraphQL `Money` scalar accepts and returns decimal strings.

The fixture's `0.10` and `0.20` must add up to exactly `0.30`. Float/double can lose precision before a balance check, so rounding the response is not enough. Strings also preserve large amounts in JSON clients. The response contains `"0.30"`, rather than the number `0.3`. I reject inputs with more than two decimal places instead of rounding them. Aggregate balances use a wider numeric type than individual amounts.

## Primary keys and seed data

I kept integer sequence IDs and added a migration that advances each sequence to the maximum seeded ID.

The seed inserts explicit IDs without advancing SERIAL sequences. Without this fix, the first transaction insert would try ID 1 and fail. IDs are unique, but do not have to be consecutive: a rollback can leave a gap. User names are unique and case-sensitive because the query identifies a user by name. I left the original migrations unchanged.

## Balance and available

I calculate balance from completed incoming and outgoing movements. Available funds equal balance minus unresolved outgoing holds.

A direct, same-direction completed or failed child closes the whole hold. For a partial capture, I release the remainder: hold 23 reserves 80.00, capture 24 spends 64.50, and 15.50 becomes available again. Failed child 26 closes hold 25. Incoming hold 27 is not spendable. Unrelated failed row 65 does not close hold 64 just because the amounts match.

A reverse-direction child is a refund, not a capture. I count every completed movement in its actual direction, including refunds and refund reversals. Account 101 therefore has balance 5723.68 and available funds 5423.68.

## Monthly stats

I group completed external cash movements by UTC calendar month and currency. Transfers between the same user's accounts do not affect income, expense or count.

I added `monthlyStats.currency` because USD, EUR and GBP cannot be added into one meaningful amount without exchange rates. The original query still works. Incoming cash flow is income; outgoing cash flow is expense. Count is the number of these movements, including refunds and reversals. Months without external completed movements are omitted.

I record refunds as income in the month they arrive, and refund reversals as expense in the month they leave. Earlier months stay unchanged. Bob's April statistics are income 400.00, expense 400.00 and count 2. This is cash-flow reporting; it does not calculate profit or perform currency conversion.

## Mutations and concurrency

I use READ COMMITTED database transactions, account row locks and database-backed idempotency keys in `WalletService.mutate`.

I claim the key in the same transaction, lock the affected accounts in ascending ID order, then check available funds. A competing writer waits and sees the committed state before checking funds. The consistent lock order prevents the usual deadlock between opposing transfers.

A transfer is one ledger row referencing both accounts. The movement and its idempotency result commit together or roll back together. Repeating the same normalized request returns its original result; reusing the key with other parameters fails. Keys do not expire, so delayed retries remain safe. All supported writers follow this locking protocol. External SQL writers must follow it too.

I do not use process-local locks or balance caches: two replicas must share the same source of truth.

## Nested data in GraphQL

I calculate each wallet response within one REPEATABLE READ transaction. Balances, available funds, statistics and history therefore use the same snapshot during concurrent writes.

The full query uses five data-read statements: user, accounts, balance/hold aggregates, statistics and history. Without transactions it uses four. There are no separate database queries per account.

I load history only when requested, including through fragments and aliases. For history, I use indexed incoming and outgoing queries with a limit, then combine the latest 1000 movements per account. This avoids ranking the entire history to return a short list. The field returns the latest 100 by default and accepts `first` up to 1000. Balances and statistics always cover the full history. I only load selected sections: a name-only query reads the user, and a statistics-only query does not load account balances or history. Fragment aliases and skip/include directives are respected. Older-history pagination can be added if needed.

## Database initialization

I run migrations in one Compose service after PostgreSQL becomes healthy. Both application replicas wait for its successful exit.

Prisma records applied migrations, so restarting the stack does not repeat the seed or reset sequences. A failed migration prevents the applications from starting. The additional migration fixes money types, constraints, indexes and sequences without changing the original migrations.

This gives one migration runner per Compose launch. It does not guarantee globally exactly-once execution across independent deployment systems. Another deployment system should also run a single migration job. `make up` preserves volumes and no longer stops the stack when the migration service finishes successfully.

## Dockerfile

I use separate build/migration and runtime stages. The builder installs from the lockfile, generates Prisma Client and compiles TypeScript. The migration image includes Prisma CLI and OpenSSL.

The runtime contains compiled output, package metadata and pruned production dependencies. It runs as a non-root user and has no Prisma CLI, source TypeScript, fixtures or tests. Compose provides init, a read-only filesystem and a temporary tmpfs. Shutdown hooks disconnect the database pools.

The runtime image is about 324 MiB. In the local check, the application started listening roughly one second after container start. This excludes image build, database initialization and healthcheck time. I use explicit image tags and a JavaScript lockfile; immutable base image digests would give stricter release reproducibility.

## Template conventions

I kept strict TypeScript, English code and documentation, Prisma migrations, tests under `tests/`, clear commit messages and code-first GraphQL.

I replaced Float money and process-local locking/cache rules to support exact calculations across replicas. I kept one application instead of adding microservices and CQRS. GraphQL money, IDs and counts have explicit types. Prisma Client is generated during the build rather than committed. Migrations run in one service. Startup preserves data. Tests use Node's built-in runner instead of adding another test framework.

The instruction files match the versions supplied with the template. The implementation choices and their reasons are documented here.

## Access and operating scope

I use a shared bearer token for a trusted service API and publish nginx on loopback only. The database is reachable inside the Compose network.

The assignment does not define end-user accounts or roles. A token holder can access all wallets, so this is not tenant isolation. The documented local token and password make the one-command example reproducible. Another environment needs managed secrets, TLS, backups and an appropriate access policy.

Production introspection and stack traces are disabled. Nginx limits request size and rate. The health endpoint reports readiness and replica identity. Kubernetes, Helm, S3, a CI/CD pipeline and remote deployment are outside this assignment.
