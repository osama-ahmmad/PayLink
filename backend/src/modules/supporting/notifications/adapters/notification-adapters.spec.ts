import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationChannel } from '../../../../common/enums/domain.enums.js';
import type { ConfigService } from '@nestjs/config';
import { EmailNotificationAdapter } from './email-notification.adapter.js';
import { NotificationAdapterRegistry } from './notification-adapter.registry.js';
import {
  normalizeNotificationError,
  validateNotificationDestination,
} from './notification-error.util.js';
import { PushNotificationAdapter } from './push-notification.adapter.js';
import { SmsNotificationAdapter } from './sms-notification.adapter.js';

function createConfigMock(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe('Notification Provider Adapters & Registry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('SmsNotificationAdapter dispatches in mock mode and over HTTP when SMS_PROVIDER_URL is set', async () => {
    const mockAdapter = new SmsNotificationAdapter();
    expect(mockAdapter.supports(NotificationChannel.SMS)).toBe(true);
    expect(mockAdapter.supports(NotificationChannel.EMAIL)).toBe(false);
    await expect(
      mockAdapter.send({
        recipientUserId: 1n,
        channel: NotificationChannel.SMS,
        destination: '+201001234567',
        messageBody: 'Hello SMS',
      }),
    ).resolves.toBe(true);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        new Response(null, { status: 503, statusText: 'Service Unavailable' }),
      );

    const httpAdapter = new SmsNotificationAdapter(
      createConfigMock({
        SMS_PROVIDER_URL: 'http://sms.local/send',
        SMS_PROVIDER_API_KEY: 'secret-key',
      }),
    );
    await expect(
      httpAdapter.send({
        recipientUserId: 1n,
        paymentId: 99n,
        channel: NotificationChannel.SMS,
        destination: '+201001234567',
        messageBody: 'Hello HTTP SMS',
      }),
    ).resolves.toBe(true);

    await expect(
      httpAdapter.send({
        recipientUserId: 1n,
        channel: NotificationChannel.SMS,
        destination: '+201001234567',
        messageBody: 'Failing HTTP SMS',
      }),
    ).rejects.toThrow('HTTP 503');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('PushNotificationAdapter and EmailNotificationAdapter support their channels and handle HTTP errors', async () => {
    const push = new PushNotificationAdapter();
    const email = new EmailNotificationAdapter();
    const registry = new NotificationAdapterRegistry([
      new SmsNotificationAdapter(),
      push,
      email,
    ]);

    expect(registry.resolve(NotificationChannel.PUSH)).toBe(push);
    expect(registry.resolve(NotificationChannel.EMAIL)).toBe(email);
    expect(registry.listRegisteredChannels()).toEqual([
      NotificationChannel.SMS,
      NotificationChannel.PUSH,
      NotificationChannel.EMAIL,
    ]);

    await expect(
      push.send({
        recipientUserId: 2n,
        channel: NotificationChannel.PUSH,
        destination: '2',
        messageBody: 'Push OK',
      }),
    ).resolves.toBe(true);

    await expect(
      email.send({
        recipientUserId: 2n,
        channel: NotificationChannel.EMAIL,
        destination: 'user@paylink.eg',
        subject: 'Receipt',
        messageBody: 'Email OK',
      }),
    ).resolves.toBe(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 502, statusText: 'Bad Gateway' }),
    );

    const httpPush = new PushNotificationAdapter(
      createConfigMock({ PUSH_PROVIDER_URL: 'http://push.local/send' }),
    );
    await expect(
      httpPush.send({
        recipientUserId: 2n,
        channel: NotificationChannel.PUSH,
        destination: '2',
        messageBody: 'Push fail',
      }),
    ).rejects.toThrow('HTTP 502');

    const httpEmail = new EmailNotificationAdapter(
      createConfigMock({ EMAIL_PROVIDER_URL: 'http://email.local/send' }),
    );
    await expect(
      httpEmail.send({
        recipientUserId: 2n,
        channel: NotificationChannel.EMAIL,
        destination: 'user@paylink.eg',
        messageBody: 'Email fail',
      }),
    ).rejects.toThrow('HTTP 502');
  });

  it('normalizes unknown, string, 4xx permanent, and 5xx transient provider errors and validates destinations', () => {
    expect(
      validateNotificationDestination(NotificationChannel.SMS, ''),
    ).toContain('Empty SMS');
    expect(
      validateNotificationDestination(NotificationChannel.SMS, 'bad-phone'),
    ).toContain('Invalid SMS');
    expect(
      validateNotificationDestination(NotificationChannel.EMAIL, 'bad-email'),
    ).toContain('Invalid EMAIL');
    expect(
      validateNotificationDestination(NotificationChannel.PUSH, '42'),
    ).toBeNull();

    const transient = normalizeNotificationError(
      new Error('SMS provider HTTP 503'),
      NotificationChannel.SMS,
    );
    expect(transient.code).toBe('SMS_PROVIDER_HTTP_503');
    expect(transient.retryable).toBe(true);

    const permanent = normalizeNotificationError(
      new Error('Email provider HTTP 400 Bad Request'),
      NotificationChannel.EMAIL,
    );
    expect(permanent.code).toBe('EMAIL_PROVIDER_HTTP_400');
    expect(permanent.retryable).toBe(false);

    const stringErr = normalizeNotificationError(
      'raw gateway failure',
      NotificationChannel.PUSH,
    );
    expect(stringErr.message).toBe('raw gateway failure');
    expect(stringErr.retryable).toBe(true);

    const unknownObj = normalizeNotificationError(
      { status: 'DOWN' },
      NotificationChannel.SMS,
    );
    expect(unknownObj.code).toBe('SMS_PROVIDER_UNKNOWN_ERROR');
    expect(unknownObj.message).toContain('DOWN');
  });
});
