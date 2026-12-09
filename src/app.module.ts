import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { AppResolver } from './app.resolver.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { WalletResolver, AccountResolver } from './wallet/wallet.resolver.js';
import { WalletService } from './wallet/wallet.service.js';
import { HealthController } from './health.controller.js';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      playground: false,
      introspection: process.env.NODE_ENV !== 'production',
      includeStacktraceInErrorResponses: false,
      formatError: (error) =>
        error.extensions?.code === 'INTERNAL_SERVER_ERROR'
          ? {
              message: 'Внутренняя ошибка сервера',
              extensions: { code: 'INTERNAL_SERVER_ERROR' },
            }
          : error,
      allowBatchedHttpRequests: false,
    }),
    PrismaModule,
  ],
  controllers: [HealthController],
  providers: [AppResolver, WalletResolver, AccountResolver, WalletService],
})
export class AppModule {}
