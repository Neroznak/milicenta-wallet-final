import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { GraphQLError } from 'graphql';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  parseMoney,
  type MonthlyStat,
  type WalletTransaction,
  type WalletUser,
} from './wallet.types.js';

type Tx = Prisma.TransactionClient;
type Balance = { id: number; balance: string; available: string };
type Movement = {
  accountId: number;
  id: number;
  amount: string;
  createdAt: Date;
};
type OperationKind = 'deposit' | 'withdraw' | 'transfer';

export type WalletSelection = {
  accounts: boolean;
  monthlyStats: boolean;
  transactions: boolean;
};

export function reject(message: string, code = 'BAD_USER_INPUT'): never {
  throw new GraphQLError(message, { extensions: { code } });
}

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  private balances(tx: Tx, ids: number[]): Promise<Balance[]> {
    return tx.$queryRaw<Balance[]>(Prisma.sql`
      SELECT a.id, b.total::text AS balance, (b.total - h.total)::text AS available
      FROM accounts a
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(amount), 0)::numeric(24,2) AS total FROM (
          SELECT amount FROM transactions WHERE account_to=a.id AND status='COMPLETED'
          UNION ALL
          SELECT -amount FROM transactions WHERE account_from=a.id AND status='COMPLETED'
        ) movements
      ) b
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(t.amount), 0)::numeric(24,2) AS total
        FROM transactions t WHERE t.account_from=a.id AND t.status='HELD'
        AND NOT EXISTS (
          SELECT 1 FROM transactions c WHERE c.parent_id=t.id
          AND c.account_from IS NOT DISTINCT FROM t.account_from
          AND c.account_to IS NOT DISTINCT FROM t.account_to
          AND c.status IN ('COMPLETED','FAILED')
        )
      ) h WHERE a.id IN (${Prisma.join(ids)}) ORDER BY a.id
    `);
  }

  private monthlyStats(tx: Tx, userId: number): Promise<MonthlyStat[]> {
    return tx.$queryRaw<MonthlyStat[]>(Prisma.sql`
        WITH movements AS (
          SELECT t.id, t.created_at, a.currency, t.amount AS income, 0::numeric AS expense
          FROM transactions t JOIN accounts a ON a.id=t.account_to
          WHERE a.user_id=${userId} AND t.status='COMPLETED'
          AND NOT EXISTS (SELECT 1 FROM accounts own WHERE own.id=t.account_from AND own.user_id=${userId})
          UNION ALL
          SELECT t.id, t.created_at, a.currency, 0::numeric, t.amount
          FROM transactions t JOIN accounts a ON a.id=t.account_from
          WHERE a.user_id=${userId} AND t.status='COMPLETED'
          AND NOT EXISTS (SELECT 1 FROM accounts own WHERE own.id=t.account_to AND own.user_id=${userId})
        )
        SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, currency,
          SUM(income)::numeric(24,2)::text AS income,
          SUM(expense)::numeric(24,2)::text AS expense, COUNT(*)::int AS count
        FROM movements GROUP BY month, currency ORDER BY month, currency
      `);
  }

  private history(tx: Tx, ids: number[]): Promise<Movement[]> {
    return tx.$queryRaw<Movement[]>(Prisma.sql`
      SELECT a.id AS "accountId", t.id, t.amount::numeric(18,2)::text AS amount,
        t.created_at AS "createdAt"
      FROM accounts a
      CROSS JOIN LATERAL (
        SELECT * FROM (
          (SELECT id, amount, created_at FROM transactions
            WHERE account_to=a.id AND status='COMPLETED'
            ORDER BY created_at DESC, id DESC LIMIT 1000)
          UNION ALL
          (SELECT id, -amount AS amount, created_at FROM transactions
            WHERE account_from=a.id AND status='COMPLETED'
            ORDER BY created_at DESC, id DESC LIMIT 1000)
        ) recent ORDER BY created_at DESC, id DESC LIMIT 1000
      ) t
      WHERE a.id IN (${Prisma.join(ids)})
      ORDER BY a.id, t.created_at, t.id
    `);
  }

  async user(
    name: string,
    selection: WalletSelection,
  ): Promise<WalletUser | null> {
    if (!name || name.length > 100)
      reject('Имя должно содержать от 1 до 100 символов.');
    return this.prisma.$transaction(
      async (tx) => {
        const user = await tx.user.findUnique({ where: { name } });
        if (!user) return null;
        const accounts = selection.accounts
          ? await tx.account.findMany({
              where: { userId: user.id },
              orderBy: { id: 'asc' },
            })
          : [];
        const ids = accounts.map((account) => account.id);
        const balanceRows = ids.length ? await this.balances(tx, ids) : [];
        const balances = new Map(
          balanceRows.map((balance) => [balance.id, balance]),
        );
        const monthlyStats = selection.monthlyStats
          ? await this.monthlyStats(tx, user.id)
          : [];
        const movements =
          selection.transactions && ids.length
            ? await this.history(tx, ids)
            : [];
        const transactions = new Map<number, WalletTransaction[]>();
        for (const movement of movements) {
          const accountHistory = transactions.get(movement.accountId);
          if (accountHistory) accountHistory.push(movement);
          else transactions.set(movement.accountId, [movement]);
        }
        return {
          name: user.name,
          accounts: accounts.map((account) => {
            const balance = balances.get(account.id)!;
            return {
              id: account.id,
              currency: account.currency,
              balance: balance.balance,
              available: balance.available,
              transactions: transactions.get(account.id) ?? [],
            };
          }),
          monthlyStats,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 10000,
      },
    );
  }

  async mutate(
    kind: OperationKind,
    amountInput: string,
    key: string,
    from: number | null,
    to: number | null,
  ): Promise<WalletTransaction> {
    const amount = parseMoney(amountInput);
    if (new Prisma.Decimal(amount).isZero())
      reject('Сумма должна быть больше нуля.');
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key))
      reject(
        'Ключ идемпотентности должен содержать от 1 до 128 латинских букв, цифр или символов ._:-',
      );
    const ids = [from, to]
      .filter((id): id is number => id !== null)
      .sort((a, b) => a - b);
    if (ids.some((id) => !Number.isInteger(id) || id < 1 || id > 2147483647))
      reject('ID счёта должен быть целым числом от 1 до 2147483647.');
    if (from !== null && from === to)
      reject('Нельзя перевести деньги на тот же счёт.');
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([kind, amount, from, to]))
      .digest('hex');
    return this.prisma.$transaction(
      async (tx) => {
        const inserted = await tx.$executeRaw(Prisma.sql`
        INSERT INTO operations(key,fingerprint) VALUES (${key},${fingerprint}) ON CONFLICT (key) DO NOTHING
      `);
        if (!inserted) {
          const previous = await tx.operation.findUniqueOrThrow({
            where: { key },
            include: { transaction: true },
          });
          if (previous.fingerprint !== fingerprint)
            reject(
              'Этот ключ идемпотентности уже использован с другими параметрами.',
              'IDEMPOTENCY_CONFLICT',
            );
          if (!previous.transaction)
            throw new Error('У сохранённой операции отсутствует транзакция.');
          return {
            id: previous.transaction.id,
            amount: previous.transaction.amount.toFixed(2),
            createdAt: previous.transaction.createdAt,
          };
        }
        const accounts = await tx.$queryRaw<
          { id: number; currency: string }[]
        >(Prisma.sql`
        SELECT id,currency FROM accounts WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE
      `);
        if (accounts.length !== ids.length)
          reject('Счёт не найден.', 'NOT_FOUND');
        if (
          accounts.length === 2 &&
          accounts[0].currency !== accounts[1].currency
        )
          reject('Перевод доступен только между счетами в одной валюте.');
        if (from !== null) {
          const [balance] = await this.balances(tx, [from]);
          if (new Prisma.Decimal(balance.available).lessThan(amount))
            reject('Недостаточно доступных средств.', 'INSUFFICIENT_FUNDS');
        }
        const transaction = await tx.transaction.create({
          data: {
            accountFromId: from,
            accountToId: to,
            amount,
            status: 'COMPLETED',
            createdAt: new Date(),
          },
        });
        await tx.operation.update({
          where: { key },
          data: { transactionId: transaction.id },
        });
        return {
          id: transaction.id,
          amount: transaction.amount.toFixed(2),
          createdAt: transaction.createdAt,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 10000,
        timeout: 15000,
      },
    );
  }
}
