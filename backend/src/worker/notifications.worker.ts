import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { OutboxRelayService } from '../modules/supporting/notifications/outbox-relay.service.js';

const DEFAULT_POLL_INTERVAL_MS = 1_000;

async function bootstrapNotificationWorker(): Promise<void> {
  const logger = new Logger('NotificationsWorker');
  const appContext = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'warn', 'error'],
  });

  const configService = appContext.get(ConfigService);
  const relayService = appContext.get(OutboxRelayService);
  const pollIntervalMs =
    configService.get<number>('NOTIFICATION_WORKER_POLL_INTERVAL_MS') ??
    DEFAULT_POLL_INTERVAL_MS;

  let stopping = false;
  let running = false;

  const runTick = async (): Promise<void> => {
    if (stopping || running) {
      return;
    }
    running = true;
    try {
      const result = await relayService.runWorkerCycle();
      if (
        result.publishedOutboxEvents > 0 ||
        result.consumedBrokerMessages > 0 ||
        result.processedRetries > 0
      ) {
        logger.log(
          `Worker cycle completed: published=${result.publishedOutboxEvents}, consumed=${result.consumedBrokerMessages}, retries=${result.processedRetries}`,
        );
      }
    } catch (error) {
      logger.error(
        `Notification worker cycle failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      running = false;
    }
  };

  logger.log(
    `PayLink Notifications Worker started (pollIntervalMs=${pollIntervalMs})`,
  );

  const timer = setInterval(() => {
    void runTick();
  }, pollIntervalMs);

  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) {
      return;
    }
    stopping = true;
    clearInterval(timer);
    logger.log(`Received ${signal}; shutting down Notifications Worker...`);
    await appContext.close();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await runTick();
}

void bootstrapNotificationWorker();
