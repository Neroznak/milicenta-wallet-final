import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const base = process.env.TEST_URL ?? 'http://127.0.0.1:3917';
const token = process.env.API_TOKEN ?? 'local-wallet-demo-token';
const prefix = `test-${randomUUID()}`;
const query = `query($name:String!){user(name:$name){name accounts{id currency balance available transactions{id amount createdAt}} monthlyStats{month currency income expense count}}}`;
function sql(statement) {
  return execFileSync(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      'db',
      'psql',
      '-U',
      'wallet',
      '-d',
      'wallet',
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
      '-c',
      statement,
    ],
    { encoding: 'utf8' },
  ).trim();
}
async function gql(query, variables = {}) {
  const response = await fetch(`${base}/graphql`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  assert.ok(
    [200, 400].includes(response.status),
    `Неожиданный HTTP-статус ${response.status}`,
  );
  return response.json();
}
async function user(name) {
  const response = await gql(query, { name });
  assert.equal(response.errors, undefined, JSON.stringify(response.errors));
  return response.data.user;
}
async function mutation(kind, input) {
  const type = kind === 'transfer' ? 'TransferInput' : 'AccountOperationInput';
  return gql(
    `mutation($input:${type}!){${kind}(input:$input){id amount createdAt}}`,
    { input },
  );
}
function cents(amount) {
  return BigInt(amount.replace('.', ''));
}
function code(response) {
  return response.errors?.[0]?.extensions?.code;
}
const fixtures = [];
function fixture(currencies = ['USD', 'USD']) {
  const name = `${prefix}-${fixtures.length}`;
  const uid = Number(
    sql(`INSERT INTO users(name) VALUES('${name}') RETURNING id;`).split(
      '\n',
    )[0],
  );
  const ids = currencies.map((currency) =>
    Number(
      sql(
        `INSERT INTO accounts(user_id,currency) VALUES(${uid},'${currency}') RETURNING id;`,
      ).split('\n')[0],
    ),
  );
  fixtures.push({ uid, ids, name });
  return { uid, ids, name };
}
function operationInput(accountId, amount, suffix = randomUUID()) {
  return { accountId, amount, idempotencyKey: `${prefix}-${suffix}` };
}

test('API кошелька с PostgreSQL и двумя репликами', async (t) => {
  t.after(() => {
    for (const { uid, ids } of fixtures) {
      sql(
        `DELETE FROM operations WHERE key LIKE '${prefix}%'; DELETE FROM transactions WHERE account_from IN (${ids}) OR account_to IN (${ids}); DELETE FROM accounts WHERE user_id=${uid}; DELETE FROM users WHERE id=${uid};`,
      );
    }
  });

  await t.test(
    'Обе реплики отвечают через nginx, запросы без токена отклоняются',
    async () => {
      const replicas = new Set();
      for (let i = 0; i < 12; i++) {
        const response = await fetch(`${base}/health`);
        assert.equal(response.status, 200);
        replicas.add((await response.json()).replica);
      }
      assert.equal(replicas.size, 2);
      const response = await fetch(`${base}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: '{ping}' }),
      });
      assert.equal(response.status, 401);
    },
  );

  await t.test(
    'Балансы, холды и пустые счета совпадают с расчётом по исходным данным',
    async () => {
      const expected = {
        Alice: [
          ['101', 'USD', '5723.68', '5423.68'],
          ['102', 'USD', '501.23', '301.23'],
          ['103', 'EUR', '972.62', '972.62'],
          ['104', 'GBP', '0.00', '0.00'],
        ],
        Bob: [
          ['201', 'USD', '620.57', '560.57'],
          ['202', 'EUR', '309.40', '309.40'],
          ['203', 'EUR', '150.00', '116.67'],
        ],
        Charlie: [
          ['301', 'USD', '1047.23', '1047.23'],
          ['302', 'GBP', '0.00', '0.00'],
        ],
      };
      for (const [name, accounts] of Object.entries(expected)) {
        const result = await user(name);
        assert.deepEqual(
          result.accounts.map((a) => [
            a.id,
            a.currency,
            a.balance,
            a.available,
          ]),
          accounts,
        );
        for (const a of result.accounts) {
          assert.equal(
            a.transactions.reduce((sum, row) => sum + cents(row.amount), 0n),
            cents(a.balance),
          );
        }
      }
    },
  );

  await t.test(
    'Поиск учитывает регистр, отсутствие пользователя и пустой кошелёк',
    async () => {
      assert.equal((await user('alice')).accounts[0].balance, '139.99');
      assert.equal((await user('Alice Jr')).accounts[0].balance, '999.99');
      assert.equal(await user('ALICE'), null);
      assert.deepEqual(await user('Dave'), {
        name: 'Dave',
        accounts: [],
        monthlyStats: [],
      });
    },
  );

  await t.test(
    'Статистика учитывает UTC, возвраты, валюты и внутренние переводы',
    async () => {
      const alice = await user('Alice');
      assert.deepEqual(alice.monthlyStats, [
        {
          month: '2025-12',
          currency: 'USD',
          income: '2500.10',
          expense: '0.00',
          count: 1,
        },
        {
          month: '2026-01',
          currency: 'USD',
          income: '2550.40',
          expense: '265.66',
          count: 7,
        },
        {
          month: '2026-02',
          currency: 'EUR',
          income: '1012.00',
          expense: '59.97',
          count: 4,
        },
        {
          month: '2026-02',
          currency: 'USD',
          income: '226.77',
          expense: '1212.33',
          count: 10,
        },
        {
          month: '2026-03',
          currency: 'EUR',
          income: '20.69',
          expense: '0.10',
          count: 3,
        },
        {
          month: '2026-03',
          currency: 'USD',
          income: '2500.10',
          expense: '64.50',
          count: 2,
        },
        {
          month: '2026-12',
          currency: 'USD',
          income: '0.00',
          expense: '9.97',
          count: 1,
        },
      ]);
      const bob = await user('Bob');
      assert.deepEqual(
        bob.monthlyStats.find((s) => s.month === '2026-04'),
        {
          month: '2026-04',
          currency: 'USD',
          income: '400.00',
          expense: '400.00',
          count: 2,
        },
      );
      assert.deepEqual((await user('Charlie')).monthlyStats[0], {
        month: '2026-01',
        currency: 'USD',
        income: '1250.00',
        expense: '77.77',
        count: 3,
      });
    },
  );

  await t.test(
    'Выбор полей, фрагменты и алиасы работают без изменения ответа',
    async () => {
      assert.deepEqual((await gql('{user(name:"Alice"){name}}')).data, {
        user: { name: 'Alice' },
      });
      const response = await gql(
        'query {user(name:"Alice"){accounts{...History}}} fragment History on WalletAccount {history:transactions(first:1){amount}}',
      );
      assert.equal(response.errors, undefined);
      assert.equal(response.data.user.accounts[0].history.length, 1);
      assert.equal(response.data.user.accounts[0].history[0].amount, '-9.97');
      const stats = await gql(
        '{user(name:"Alice"){monthlyStats{month currency}}}',
      );
      assert.equal(stats.errors, undefined);
      assert.equal(stats.data.user.monthlyStats.length, 7);
      const skipped = await gql(
        'query($skip:Boolean!){user(name:"Alice"){name accounts @skip(if:$skip){transactions{amount}} monthlyStats @include(if:false){month}}}',
        { skip: true },
      );
      assert.deepEqual(skipped.data, { user: { name: 'Alice' } });
    },
  );

  await t.test(
    'После загрузки исходных данных работают пополнение, списание и перевод',
    async () => {
      const f = fixture();
      assert.ok(f.ids.every((id) => id > 1001));
      assert.equal(
        (await mutation('deposit', operationInput(f.ids[0], '0.10'))).errors,
        undefined,
      );
      assert.equal(
        (await mutation('deposit', operationInput(f.ids[0], '0.20'))).errors,
        undefined,
      );
      assert.equal((await user(f.name)).accounts[0].balance, '0.30');
      assert.equal(
        (await mutation('withdraw', operationInput(f.ids[0], '0.10'))).errors,
        undefined,
      );
      assert.equal(
        (
          await mutation('transfer', {
            fromAccountId: f.ids[0],
            toAccountId: f.ids[1],
            amount: '0.20',
            idempotencyKey: `${prefix}-transfer`,
          })
        ).errors,
        undefined,
      );
      assert.deepEqual(
        (await user(f.name)).accounts.map((a) => a.balance),
        ['0.00', '0.20'],
      );
      assert.equal(
        Number(
          sql(
            `SELECT count(*) FROM transactions WHERE account_from=${f.ids[0]} AND account_to=${f.ids[1]}`,
          ),
        ),
        1,
      );
    },
  );

  await t.test('Некорректные запросы не меняют баланс', async () => {
    const f = fixture(['USD', 'EUR']);
    for (const amount of [
      '0.00',
      '-1.00',
      '0.001',
      'NaN',
      0.1,
      '10000000000000000.00',
    ]) {
      const response = await mutation(
        'deposit',
        operationInput(f.ids[0], amount),
      );
      assert.ok(response.errors);
    }
    assert.equal(
      code(await mutation('withdraw', operationInput(f.ids[0], '1.00'))),
      'INSUFFICIENT_FUNDS',
    );
    assert.equal(
      code(await mutation('deposit', operationInput(2147483647, '1.00'))),
      'NOT_FOUND',
    );
    assert.equal(
      code(await mutation('deposit', operationInput(-1, '1.00'))),
      'BAD_USER_INPUT',
    );
    assert.equal(
      code(
        await mutation('transfer', {
          fromAccountId: f.ids[0],
          toAccountId: f.ids[0],
          amount: '1',
          idempotencyKey: `${prefix}-same`,
        }),
      ),
      'BAD_USER_INPUT',
    );
    assert.equal(
      code(
        await mutation('transfer', {
          fromAccountId: f.ids[0],
          toAccountId: f.ids[1],
          amount: '1',
          idempotencyKey: `${prefix}-fx`,
        }),
      ),
      'BAD_USER_INPUT',
    );
    assert.deepEqual(
      (await user(f.name)).accounts.map((a) => a.balance),
      ['0.00', '0.00'],
    );
  });

  await t.test(
    'Исходящий холд ограничивает списание, исполнение и отказ освобождают резерв',
    async () => {
      const f = fixture();
      await mutation('deposit', operationInput(f.ids[0], '100'));
      const hold = Number(
        sql(
          `INSERT INTO transactions(account_from,amount,status) VALUES(${f.ids[0]},80,'HELD') RETURNING id`,
        ).split('\n')[0],
      );
      assert.equal((await user(f.name)).accounts[0].available, '20.00');
      assert.equal(
        code(await mutation('withdraw', operationInput(f.ids[0], '20.01'))),
        'INSUFFICIENT_FUNDS',
      );
      sql(
        `INSERT INTO transactions(account_from,amount,status,parent_id) VALUES(${f.ids[0]},64.50,'COMPLETED',${hold})`,
      );
      const a = (await user(f.name)).accounts[0];
      assert.equal(a.balance, '35.50');
      assert.equal(a.available, '35.50');
    },
  );

  await t.test(
    'Одновременные повторы запроса создают одну операцию на обеих репликах',
    async () => {
      const f = fixture();
      const input = operationInput(f.ids[0], '10.00', 'repeat');
      const responses = await Promise.all(
        Array.from({ length: 12 }, () => mutation('deposit', input)),
      );
      assert.ok(
        responses.every((r) => !r.errors),
        JSON.stringify(responses),
      );
      assert.equal(new Set(responses.map((r) => r.data.deposit.id)).size, 1);
      assert.equal((await user(f.name)).accounts[0].balance, '10.00');
      assert.equal(
        code(await mutation('deposit', { ...input, amount: '11.00' })),
        'IDEMPOTENCY_CONFLICT',
      );
      assert.equal(
        code(await mutation('withdraw', input)),
        'IDEMPOTENCY_CONFLICT',
      );
      const replay = await mutation('deposit', { ...input, amount: '10' });
      assert.deepEqual(replay.data, responses[0].data);
    },
  );

  await t.test(
    'Конкурентные списания не позволяют потратить одни деньги дважды',
    async () => {
      const f = fixture();
      await mutation('deposit', operationInput(f.ids[0], '100'));
      const responses = await Promise.all(
        Array.from({ length: 12 }, () =>
          mutation('withdraw', operationInput(f.ids[0], '30')),
        ),
      );
      assert.equal(responses.filter((r) => !r.errors).length, 3);
      assert.equal(
        responses.filter((r) => code(r) === 'INSUFFICIENT_FUNDS').length,
        9,
      );
      assert.equal((await user(f.name)).accounts[0].available, '10.00');
    },
  );

  await t.test(
    'Встречные переводы проходят без взаимной блокировки, чтение согласовано',
    async () => {
      const f = fixture();
      for (const id of f.ids)
        await mutation('deposit', operationInput(id, '100'));
      const reads = [];
      const transfers = Array.from({ length: 12 }, (_, i) =>
        mutation('transfer', {
          fromAccountId: f.ids[i % 2],
          toAccountId: f.ids[1 - (i % 2)],
          amount: '1',
          idempotencyKey: `${prefix}-opposing-${i}`,
        }),
      );
      for (let i = 0; i < 8; i++) reads.push(user(f.name));
      const responses = await Promise.all(transfers);
      assert.ok(
        responses.every((r) => !r.errors),
        JSON.stringify(responses),
      );
      for (const snapshot of await Promise.all(reads)) {
        assert.equal(
          snapshot.accounts.reduce((sum, a) => sum + cents(a.balance), 0n),
          20000n,
        );
        for (const a of snapshot.accounts)
          assert.equal(
            a.transactions.reduce((sum, r) => sum + cents(r.amount), 0n),
            cents(a.balance),
          );
      }
      assert.deepEqual(
        (await user(f.name)).accounts.map((a) => a.balance),
        ['100.00', '100.00'],
      );
    },
  );

  await t.test(
    'Длинная история ограничена, но баланс учитывает все операции',
    async () => {
      const f = fixture();
      sql(`
      INSERT INTO transactions(account_to,amount,status,created_at)
      SELECT ${f.ids[0]},1,'COMPLETED',TIMESTAMPTZ '2026-01-01'+ n * INTERVAL '2 seconds'
      FROM generate_series(1,1300) n;
      INSERT INTO transactions(account_from,account_to,amount,status,created_at)
      SELECT ${f.ids[0]},${f.ids[1]},0.1,'COMPLETED',TIMESTAMPTZ '2026-01-01'+ (n * 2 + 1) * INTERVAL '1 second'
      FROM generate_series(1,1300) n;
    `);
      const response = await gql(
        'query($name:String!){user(name:$name){accounts{id balance transactions(first:1000){amount createdAt}}}}',
        { name: f.name },
      );
      assert.equal(response.errors, undefined);
      const account = response.data.user.accounts[0];
      assert.equal(account.balance, '1170.00');
      assert.equal(account.transactions.length, 1000);
      assert.deepEqual(account.transactions[0], {
        amount: '1.00',
        createdAt: '2026-01-01T00:26:42.000Z',
      });
      assert.deepEqual(account.transactions.at(-1), {
        amount: '-0.10',
        createdAt: '2026-01-01T00:43:21.000Z',
      });
      assert.equal((await user(f.name)).accounts[0].transactions.length, 100);
    },
  );

  await t.test(
    'Сбой БД откатывает перевод вместе с ключом идемпотентности',
    async () => {
      const f = fixture();
      await mutation('deposit', operationInput(f.ids[0], '100'));
      const failureKey = `${prefix}-rollback`;
      sql(
        `CREATE FUNCTION wallet_test_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.key='${failureKey}' THEN RAISE EXCEPTION 'Проверочный сбой БД'; END IF; RETURN NEW; END $$; CREATE TRIGGER wallet_test_reject BEFORE UPDATE ON operations FOR EACH ROW EXECUTE FUNCTION wallet_test_reject();`,
      );
      const input = {
        fromAccountId: f.ids[0],
        toAccountId: f.ids[1],
        amount: '40',
        idempotencyKey: failureKey,
      };
      try {
        assert.ok((await mutation('transfer', input)).errors);
        assert.deepEqual(
          (await user(f.name)).accounts.map((a) => a.balance),
          ['100.00', '0.00'],
        );
        assert.equal(
          sql(`SELECT count(*) FROM operations WHERE key='${failureKey}'`),
          '0',
        );
      } finally {
        sql(
          'DROP TRIGGER wallet_test_reject ON operations; DROP FUNCTION wallet_test_reject();',
        );
      }
      assert.equal((await mutation('transfer', input)).errors, undefined);
      assert.deepEqual(
        (await user(f.name)).accounts.map((a) => a.balance),
        ['60.00', '40.00'],
      );
    },
  );
});
