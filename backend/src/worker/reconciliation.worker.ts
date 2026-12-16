import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { ReconciliationOutboxRelayService } from '../modules/wallet-financial/reconciliation/events/reconciliation-outbox-relay.service.js';
import {
  RECONCILIATION_EVENT_BROKER,
  type ReconciliationEventBroker,
} from '../modules/wallet-financial/reconciliation/interfaces/reconciliation-events.interface.js';

const DEFAULT_POLL_INTERVAL_MS = 1_000;

async function bootstrapReconciliationWorker(): Promise<void> {
  const logger = new Logger('ReconciliationWorker');
  const appContext = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'warn', 'error'],
  });

  const configService = appContext.get(ConfigService);
  const relayService = appContext.get(ReconciliationOutboxRelayService);
  const broker = appContext.get<ReconciliationEventBroker>(
    RECONCILIATION_EVENT_BROKER,
  );
  const pollIntervalMs =
    configService.get<number>('RECONCILIATION_WORKER_POLL_INTERVAL_MS') ??
    DEFAULT_POLL_INTERVAL_MS;

  const brokerReady = await broker.isReady();
  logger.log(
    `PayLink Reconciliation Worker initialized (broker=${broker.name}, ready=${String(brokerReady)}, pollIntervalMs=${pollIntervalMs})`,
  );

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
        result.failedBrokerMessages > 0 ||
        result.deadLetteredBrokerMessages > 0
      ) {
        logger.log(
          `Reconciliation worker cycle completed: published=${result.publishedOutboxEvents}, consumed=${result.consumedBrokerMessages}, duplicates=${result.duplicateBrokerMessages}, failed=${result.failedBrokerMessages}, deadLettered=${result.deadLetteredBrokerMessages}`,
        );
      }
    } catch (error) {
      logger.error(
        `Reconciliation worker cycle failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void runTick();
  }, pollIntervalMs);

  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) {
      return;
    }
    stopping = true;
    clearInterval(timer);
    logger.log(`Received ${signal}; shutting down Reconciliation Worker...`);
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

void bootstrapReconciliationWorker();
