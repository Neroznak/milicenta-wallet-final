import {
  Field,
  GraphQLISODateTime,
  ID,
  InputType,
  Int,
  ObjectType,
} from '@nestjs/graphql';
import { GraphQLError, GraphQLScalarType, Kind } from 'graphql';

export function parseMoney(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^(0|[1-9]\d{0,15})(\.\d{1,2})?$/.test(value)
  ) {
    throw new GraphQLError(
      'Сумма должна быть строкой с неотрицательным числом: до 16 цифр в целой части и до двух после точки.',
      { extensions: { code: 'BAD_USER_INPUT' } },
    );
  }
  const [whole, fraction = ''] = value.split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

export const Money = new GraphQLScalarType({
  name: 'Money',
  description:
    'Точная сумма в виде строки с двумя знаками после точки. На вход принимаются неотрицательные значения.',
  serialize(value: unknown): string {
    if (typeof value !== 'string' || !/^-?\d+\.\d{2}$/.test(value))
      throw new GraphQLError('Некорректный формат суммы в ответе.');
    return value;
  },
  parseValue: parseMoney,
  parseLiteral(ast) {
    if (ast.kind !== Kind.STRING)
      throw new GraphQLError('Сумму нужно передавать строкой.');
    return parseMoney(ast.value);
  },
});

@ObjectType()
export class WalletTransaction {
  @Field(() => ID) id!: number;
  @Field(() => Money) amount!: string;
  @Field(() => GraphQLISODateTime) createdAt!: Date;
}

@ObjectType()
export class WalletAccount {
  @Field(() => ID) id!: number;
  @Field() currency!: string;
  @Field(() => Money) balance!: string;
  @Field(() => Money) available!: string;
  transactions!: WalletTransaction[];
}

@ObjectType()
export class MonthlyStat {
  @Field() month!: string;
  @Field() currency!: string;
  @Field(() => Money) income!: string;
  @Field(() => Money) expense!: string;
  @Field(() => Int) count!: number;
}

@ObjectType()
export class WalletUser {
  @Field() name!: string;
  @Field(() => [WalletAccount]) accounts!: WalletAccount[];
  @Field(() => [MonthlyStat]) monthlyStats!: MonthlyStat[];
}

@InputType({ isAbstract: true })
class OperationInput {
  @Field(() => Money) amount!: string;
  @Field() idempotencyKey!: string;
}

@InputType()
export class AccountOperationInput extends OperationInput {
  @Field(() => Int) accountId!: number;
}

@InputType()
export class TransferInput extends OperationInput {
  @Field(() => Int) fromAccountId!: number;
  @Field(() => Int) toAccountId!: number;
}
