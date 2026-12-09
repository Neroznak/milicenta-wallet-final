import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { Logger } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

async function bootstrap() {
  const token = process.env.API_TOKEN;
  if (!token || token.length < 16)
    throw new Error('В API_TOKEN должно быть не меньше 16 символов.');
  const expected = Buffer.from(`Bearer ${token}`);
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.use('/graphql', (req: Request, res: Response, next: NextFunction) => {
    const supplied = Buffer.from(req.headers.authorization ?? '');
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      res.status(401).json({ error: 'Нет доступа' });
      return;
    }
    next();
  });
  const port = Number(process.env.PORT ?? 3917);
  await app.listen(port, '0.0.0.0');
  Logger.log(`API кошелька запущен на порту ${port}`, 'Bootstrap');
}

await bootstrap();
