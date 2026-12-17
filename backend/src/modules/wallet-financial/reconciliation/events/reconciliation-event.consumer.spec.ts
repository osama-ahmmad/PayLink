import { HttpStatus } from '@nestjs/common';
import { vi } from 'vitest';
import { DomainErrorCode } from '../../../../common/exceptions/domain.exception.js';
import { RECONCILIATION_EVENT_TYPES } from '../interfaces/reconciliation-events.interface.js';
import type { ReconciliationService } from '../reconciliation.service.js';
import { OutboxOnlyReconciliationEventPublisher } from './outbox-reconciliation-event.publisher.js';
import { ReconciliationEventConsumer } from './reconciliation-event.consumer.js';

describe('ReconciliationEventConsumer & OutboxOnlyReconciliationEventPublisher', () => {
  it('delegates valid reconciliation.settlement_file.received events to ReconciliationService.ingestAndReconcile', async () => {
    const ingestAndReconcile = vi.fn().mockResolvedValue({
      idempotentReplay: false,
      report: { id: 10n },
    });
    const consumer = new ReconciliationEventConsumer({
      ingestAndReconcile,
    } as unknown as ReconciliationService);

    const result = await consumer.handleSettlementFileReceived({
      eventId: 'evt-recon-1',
      eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
      occurredAt: '2026-12-12T02:00:00.000Z',
      billerId: '10',
      fileName: 'electroco-2026-12-12.csv',
      businessDate: '2026-12-12',
      storageKey: 'settlements/electroco/2026-12-12.csv',
      csvContent: 'payment_reference,amount,status\nPAY-1,100.00,PAID',
    });

    expect(result.idempotentReplay).toBe(false);
    expect(ingestAndReconcile).toHaveBeenCalledWith({
      billerId: '10',
      fileName: 'electroco-2026-12-12.csv',
      fileChecksum: undefined,
      businessDate: '2026-12-12',
      storageKey: 'settlements/electroco/2026-12-12.csv',
      csvContent: 'payment_reference,amount,status\nPAY-1,100.00,PAID',
    });
  });

  it('rejects unsupported eventType or invalid billerId with 400 VALIDATION_ERROR', async () => {
    const consumer = new ReconciliationEventConsumer({
      ingestAndReconcile: vi.fn(),
    } as unknown as ReconciliationService);

    await expect(
      consumer.handleSettlementFileReceived({
        eventId: 'evt-bad-1',
        eventType: 'payment.completed' as never,
        occurredAt: '2026-12-12T02:00:00.000Z',
        billerId: '10',
        fileName: 'f.csv',
        businessDate: '2026-12-12',
        storageKey: 'settlements/f.csv',
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
      status: HttpStatus.BAD_REQUEST,
    });

    await expect(
      consumer.handleSettlementFileReceived({
        eventId: 'evt-bad-2',
        eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
        occurredAt: '2026-12-12T02:00:00.000Z',
        billerId: 'not-a-bigint',
        fileName: 'f.csv',
        businessDate: '2026-12-12',
        storageKey: 'settlements/f.csv',
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
      status: HttpStatus.BAD_REQUEST,
    });
  });

  it('OutboxOnlyReconciliationEventPublisher resolves safely without external broker dependency', async () => {
    const publisher = new OutboxOnlyReconciliationEventPublisher();
    await expect(
      publisher.publish({
        eventType: RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
        reportId: '99',
        billerId: '10',
        billerCode: 'ELECTROCO',
        reportDate: '2026-12-12',
        discrepancyRecords: 1,
        criticalDiscrepancyCount: 1,
        amountMismatchCount: 0,
        missingInBillerCount: 0,
      }),
    ).resolves.toBeUndefined();
  });

  it('handles outbound report.generated and discrepancy.detected events idempotently via handleBrokerMessage', async () => {
    const consumer = new ReconciliationEventConsumer({
      ingestAndReconcile: vi.fn(),
    } as unknown as ReconciliationService);

    const discrepancyMsg = {
      eventId: 'outbox-501',
      outboxEventId: '501',
      aggregateType: 'ReconciliationReport',
      aggregateId: '99',
      eventType: RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
      occurredAt: '2026-12-17T02:00:00.000Z',
      payload: {
        eventType: RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
        reportId: '99',
        billerId: '10',
        billerCode: 'ELECTROCO',
        reportDate: '2026-12-17',
        discrepancyRecords: 2,
        criticalDiscrepancyCount: 1,
        amountMismatchCount: 1,
        missingInBillerCount: 0,
      },
    } as const;

    const first = await consumer.handleBrokerMessage(discrepancyMsg);
    expect(first).toMatchObject({
      status: 'PROCESSED',
      reportId: '99',
      eventId: '501',
    });

    const duplicate = await consumer.handleBrokerMessage(discrepancyMsg);
    expect(duplicate).toMatchObject({
      status: 'DUPLICATE_IGNORED',
      reportId: '99',
      eventId: '501',
    });

    await expect(
      consumer.handleBrokerMessage({
        ...discrepancyMsg,
        eventType: 'unsupported.event' as never,
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
      status: HttpStatus.BAD_REQUEST,
    });
  });
});
