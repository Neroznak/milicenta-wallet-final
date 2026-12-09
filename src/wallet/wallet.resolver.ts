import {
  Args,
  Info,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import {
  Kind,
  GraphQLIncludeDirective,
  GraphQLSkipDirective,
  getDirectiveValues,
  type GraphQLResolveInfo,
  type SelectionSetNode,
} from 'graphql';
import { WalletService, reject } from './wallet.service.js';
import {
  AccountOperationInput,
  TransferInput,
  WalletAccount,
  WalletTransaction,
  WalletUser,
} from './wallet.types.js';

function selectedFields(info: GraphQLResolveInfo): Set<string> {
  const fields = new Set<string>();
  const seen = new Set<string>();
  function walk(set: SelectionSetNode | undefined): void {
    for (const selection of set?.selections ?? []) {
      if (
        getDirectiveValues(GraphQLSkipDirective, selection, info.variableValues)
          ?.if === true ||
        getDirectiveValues(
          GraphQLIncludeDirective,
          selection,
          info.variableValues,
        )?.if === false
      )
        continue;
      if (selection.kind === Kind.FIELD) {
        fields.add(selection.name.value);
        walk(selection.selectionSet);
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        walk(selection.selectionSet);
      } else if (!seen.has(selection.name.value)) {
        seen.add(selection.name.value);
        walk(info.fragments[selection.name.value]?.selectionSet);
      }
    }
  }
  for (const node of info.fieldNodes) walk(node.selectionSet);
  return fields;
}

@Resolver(() => WalletUser)
export class WalletResolver {
  constructor(private readonly wallet: WalletService) {}
  @Query(() => WalletUser, { nullable: true })
  user(@Args('name') name: string, @Info() info: GraphQLResolveInfo) {
    const fields = selectedFields(info);
    return this.wallet.user(name, {
      accounts: fields.has('accounts'),
      monthlyStats: fields.has('monthlyStats'),
      transactions: fields.has('transactions'),
    });
  }
  @Mutation(() => WalletTransaction)
  deposit(@Args('input') input: AccountOperationInput) {
    return this.wallet.mutate(
      'deposit',
      input.amount,
      input.idempotencyKey,
      null,
      input.accountId,
    );
  }
  @Mutation(() => WalletTransaction)
  withdraw(@Args('input') input: AccountOperationInput) {
    return this.wallet.mutate(
      'withdraw',
      input.amount,
      input.idempotencyKey,
      input.accountId,
      null,
    );
  }
  @Mutation(() => WalletTransaction)
  transfer(@Args('input') input: TransferInput) {
    return this.wallet.mutate(
      'transfer',
      input.amount,
      input.idempotencyKey,
      input.fromAccountId,
      input.toAccountId,
    );
  }
}

@Resolver(() => WalletAccount)
export class AccountResolver {
  @ResolveField(() => [WalletTransaction])
  transactions(
    @Parent() account: WalletAccount,
    @Args('first', { type: () => Int, defaultValue: 100 }) first: number,
  ) {
    if (first < 1 || first > 1000)
      reject('Параметр first должен быть от 1 до 1000.');
    return account.transactions.slice(-first);
  }
}
