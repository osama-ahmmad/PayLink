import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxEventStatus } from '../../../../common/enums/domain.enums.js';
import { DomainException } from '../../../../common/exceptions/domain.exception.js';
import { PrismaService } from '../../../../prisma/prisma.service.js';
import {
  RECONCILIATION_EVENT_BROKER,
  RECONCILIATION_EVENT_PUBLISHER,
  RECONCILIATION_OUTBOX_EVENT_TYPES,
  type ReconciliationBrokerMessage,
  type ReconciliationEventBroker,
  type ReconciliationEventPublisher,
  type ReconciliationOutboundEvent,
} from '../interfaces/reconciliation-events.interface.js';
import { ReconciliationEventConsumer } from './reconciliation-event.consumer.js';

const DEFAULT_MAX_OUTBOX_PUBLISH_RETRIES = 5;
const DEFAULT_OUTBOX_PUBLISH_BASE_DELAY_MS = 1_000;
const DEFAULT_MAX_CONSUME_RETRIES = 3;

export interface ReconciliationRelayOptions {
  readonly maxPublishRetries?: number;
  readonly publishRetryBaseDelayMs?: number;
  readonly maxConsumeRetries?: number;
}

export interface ReconciliationConsumeCycleResult {
  readonly consumedBrokerMessages: number;
  readonly duplicateBrokerMessages: number;
  readonly failedBrokerMessages: number;
  readonly deadLetteredBrokerMessages: number;
}

export interface ReconciliationWorkerCycleResult
  extends ReconciliationConsumeCycleResult {
  readonly publishedOutboxEvents: number;
}

function isNonRetryableDomainError(error: unknown): boolean {
  if (!(error instanceof DomainException)) {
    return false;
  }
  const status = error.getStatus();
  return (
    status === HttpStatus.BAD_REQUEST ||
    status === HttpStatus.NOT_FOUND ||
    status === HttpStatus.CONFLICT ||
    status === HttpStatus.UNPROCESSABLE_ENTITY
  );
}

/**
 * Durable Transactional Outbox Relay & Broker Consumer for `ReconciliationModule`
 * (Brief §3.4 Architecture Evolution, ADR-002).
 *
 * 1. Polls committed `PENDING` reconciliation rows from PostgreSQL `outbox_events`
 *    (`reconciliation.report.generated`, `reconciliation.discrepancy.detected`)
 *    and publishes them durably via `RECONCILIATION_EVENT_PUBLISHER` (Redis Streams).
 *    Rows are NEVER marked `PUBLISHED` before the broker publish operation succeeds.
 * 2. On broker publish failure, preserves `PENDING` status, increments `retryCount`,
 *    and schedules exponential backoff (`baseDelayMs * 2^(retry-1)`) until
 *    `maxPublishRetries` is exhausted, transitioning to `FAILED`.
 * 3. Consumes messages from `RECONCILIATION_EVENT_BROKER` via a dedicated consumer
 *    group (`paylink-reconciliation-workers`), dispatching to
 *    `ReconciliationEventConsumer` with safe acknowledgement (`XACK` only after
 *    handler resolution), duplicate protection, transient retry handling, and
 *    worker restart PEL recovery.
 */
@Injectable()
export class ReconciliationOutboxRelayService {
  private readonly logger = new Logger(ReconciliationOutboxRelayService.name);
  private readonly maxPublishRetries: number;
  private readonly publishRetryBaseDelayMs: number;
  private readonly maxConsumeRetries: number;
  private readonly consumeRetryCounts = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(RECONCILIATION_EVENT_BROKER)
    private readonly broker: ReconciliationEventBroker,
    @Inject(RECONCILIATION_EVENT_PUBLISHER)
    private readonly publisher: ReconciliationEventPublisher,
    private readonly consumer: ReconciliationEventConsumer,
    @Optional() configService?: ConfigService,
    @Optional() options?: ReconciliationRelayOptions,
  ) {
    this.maxPublishRetries =
      options?.maxPublishRetries ??
      configService?.get<number>('RECONCILIATION_MAX_PUBLISH_RETRIES') ??
      DEFAULT_MAX_OUTBOX_PUBLISH_RETRIES;
    this.publishRetryBaseDelayMs =
      options?.publishRetryBaseDelayMs ??
      configService?.get<number>('RECONCILIATION_PUBLISH_RETRY_BASE_DELAY_MS') ??
      DEFAULT_OUTBOX_PUBLISH_BASE_DELAY_MS;
    this.maxConsumeRetries =
      options?.maxConsumeRetries ??
      configService?.get<number>('RECONCILIATION_MAX_CONSUME_RETRIES') ??
      DEFAULT_MAX_CONSUME_RETRIES;
  }

  async publishPendingOutboxEvents(
    limit = 100,
    now: Date = new Date(),
  ): Promise<number> {
    const dueEvents = await this.prisma.outboxEvent.findMany({
      where: {
        status: OutboxEventStatus.PENDING,
        eventType: { in: Array.from(RECONCILIATION_OUTBOX_EVENT_TYPES) },
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });

    let publishedCount = 0;

    for (const event of dueEvents) {
      const payload = event.payload as unknown as ReconciliationOutboundEvent;

      try {
        await this.publisher.publish(payload, {
          eventId: `outbox-${event.id.toString()}`,
          outboxEventId: event.id.toString(),
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId.toString(),
          occurredAt: event.createdAt.toISOString(),
        });

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: OutboxEventStatus.PUBLISHED,
            publishedAt: now,
            nextAttemptAt: null,
          },
        });
        publishedCount += 1;
      } catch (error) {
        const nextRetry = event.retryCount + 1;
        const exhausted = nextRetry > this.maxPublishRetries;
        const delayMs =
          this.publishRetryBaseDelayMs * Math.pow(2, nextRetry - 1);

        this.logger.error(
          `Failed to publish reconciliation outbox event #${event.id.toString()} (${event.eventType}) via ${this.broker.name} (attempt ${nextRetry}/${this.maxPublishRetries}): ${error instanceof Error ? error.message : 'unknown error'}`,
        );

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: exhausted
              ? OutboxEventStatus.FAILED
              : OutboxEventStatus.PENDING,
            retryCount: exhausted ? this.maxPublishRetries : nextRetry,
            nextAttemptAt: exhausted ? null : new Date(now.getTime() + delayMs),
          },
        });
      }
    }

    return publishedCount;
  }

  async consumeBrokerEvents(
    maxMessages = 100,
  ): Promise<ReconciliationConsumeCycleResult> {
    let consumedBrokerMessages = 0;
    let duplicateBrokerMessages = 0;
    let failedBrokerMessages = 0;
    let deadLetteredBrokerMessages = 0;

    await this.broker.consume(
      async (message: ReconciliationBrokerMessage) => {
        const retryKey = message.messageId ?? message.eventId;

        try {
          const outcome = await this.consumer.handleBrokerMessage(message);
          this.consumeRetryCounts.delete(retryKey);
          consumedBrokerMessages += 1;
          if (outcome.status === 'DUPLICATE_IGNORED') {
            duplicateBrokerMessages += 1;
          }
        } catch (error) {
          if (isNonRetryableDomainError(error)) {
            this.consumeRetryCounts.delete(retryKey);
            deadLetteredBrokerMessages += 1;
            this.logger.error(
              `Non-retryable validation/domain error for reconciliation event ${message.eventType} (eventId=${message.eventId}, messageId=${message.messageId ?? 'n/a'}); acknowledging to prevent poison loop: ${error instanceof Error ? error.message : 'unknown error'}`,
            );
            return;
          }

          const attempts = (this.consumeRetryCounts.get(retryKey) ?? 0) + 1;
          if (attempts > this.maxConsumeRetries) {
            this.consumeRetryCounts.delete(retryKey);
            deadLetteredBrokerMessages += 1;
            this.logger.error(
              `Exhausted ${this.maxConsumeRetries} consume retries for reconciliation event ${message.eventType} (eventId=${message.eventId}, messageId=${message.messageId ?? 'n/a'}); dead-lettering and acknowledging: ${error instanceof Error ? error.message : 'unknown error'}`,
            );
            return;
          }

          this.consumeRetryCounts.set(retryKey, attempts);
          this.logger.warn(
            `Transient failure handling reconciliation event ${message.eventType} (eventId=${message.eventId}, messageId=${message.messageId ?? 'n/a'}, attempt ${attempts}/${this.maxConsumeRetries}); leaving unacknowledged in PEL for retry: ${error instanceof Error ? error.message : 'unknown error'}`,
          );
          throw error;
        }
      },
      {
        maxMessages,
        continueOnError: true,
        onError: () => {
          failedBrokerMessages += 1;
        },
      },
    );

    return {
      consumedBrokerMessages,
      duplicateBrokerMessages,
      failedBrokerMessages,
      deadLetteredBrokerMessages,
    };
  }

  async runWorkerCycle(
    now: Date = new Date(),
  ): Promise<ReconciliationWorkerCycleResult> {
    const publishedOutboxEvents = await this.publishPendingOutboxEvents(
      100,
      now,
    );
    const consumeResult = await this.consumeBrokerEvents(100);

    return {
      publishedOutboxEvents,
      ...consumeResult,
    };
  }
}
