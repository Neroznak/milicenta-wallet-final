import test from 'node:test';
import assert from 'node:assert/strict';
import { Kind } from 'graphql';
import { Money, parseMoney } from '../dist/wallet/wallet.types.js';

test('Денежные суммы сохраняются без потери точности', () => {
  assert.equal(parseMoney('0.1'), '0.10');
  assert.equal(parseMoney('0.20'), '0.20');
  assert.equal(parseMoney('9999999999999999.99'), '9999999999999999.99');
  assert.equal(Money.serialize('-15.50'), '-15.50');
});

test('Некорректные суммы и значения вне диапазона отклоняются', () => {
  for (const value of [
    0.1,
    null,
    '',
    '-1',
    '01',
    '1e2',
    'NaN',
    'Infinity',
    '1.001',
    '10000000000000000',
    ' 1.00',
  ]) {
    assert.throws(() => parseMoney(value));
  }
  assert.throws(() => Money.parseLiteral({ kind: Kind.FLOAT, value: '0.1' }));
  assert.equal(Money.parseLiteral({ kind: Kind.STRING, value: '0.1' }), '0.10');
});
