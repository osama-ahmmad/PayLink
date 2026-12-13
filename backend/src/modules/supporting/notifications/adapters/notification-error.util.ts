import { NotificationChannel } from '../../../../common/enums/domain.enums.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9]{7,20}$/;
const MAX_ERROR_LENGTH = 500;

export interface NormalizedNotificationError {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

export function validateNotificationDestination(
  channel: NotificationChannel,
  destination: string,
): string | null {
  const trimmed = destination.trim();
  if (!trimmed) {
    return `Empty ${channel} destination`;
  }
  if (channel === NotificationChannel.SMS && !PHONE_PATTERN.test(trimmed)) {
    return `Invalid SMS phone destination: "${trimmed}"`;
  }
  if (channel === NotificationChannel.EMAIL && !EMAIL_PATTERN.test(trimmed)) {
    return `Invalid EMAIL destination: "${trimmed}"`;
  }
  return null;
}

export function normalizeNotificationError(
  error: unknown,
  channel: NotificationChannel,
): NormalizedNotificationError {
  if (error instanceof Error) {
    const rawMessage = (error.message || error.name || 'Provider error')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, MAX_ERROR_LENGTH);

    const statusMatch = rawMessage.match(/\b(4\d{2}|5\d{2})\b/);
    const statusCode = statusMatch ? Number(statusMatch[1]) : null;
    const isClientPermanentError =
      statusCode !== null && statusCode >= 400 && statusCode < 500 && statusCode !== 429;

    return {
      code:
        error.name === 'AbortError'
          ? `${channel}_PROVIDER_TIMEOUT`
          : statusCode
            ? `${channel}_PROVIDER_HTTP_${statusCode}`
            : `${channel}_PROVIDER_ERROR`,
      message: rawMessage,
      retryable: !isClientPermanentError,
    };
  }

  if (typeof error === 'string') {
    return {
      code: `${channel}_PROVIDER_ERROR`,
      message: error.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_ERROR_LENGTH) || 'Provider error',
      retryable: true,
    };
  }

  try {
    const serialized = JSON.stringify(error);
    return {
      code: `${channel}_PROVIDER_UNKNOWN_ERROR`,
      message: (serialized ?? 'Unknown notification provider error').slice(
        0,
        MAX_ERROR_LENGTH,
      ),
      retryable: true,
    };
  } catch {
    return {
      code: `${channel}_PROVIDER_UNKNOWN_ERROR`,
      message: 'Unknown notification provider error',
      retryable: true,
    };
  }
}
