import { Injectable } from '@nestjs/common';
import { NotificationChannel } from '../../../../common/enums/domain.enums.js';
import type { NotificationTemplateKey } from '../interfaces/notification-events.interface.js';

export interface RenderedNotificationTemplate {
  readonly subject?: string;
  readonly body: string;
}

interface ChannelTemplateDefinition {
  readonly subject?: string;
  readonly body: string;
  readonly allowedVariables: readonly string[];
}

const TEMPLATE_CATALOG: Record<
  NotificationTemplateKey,
  Record<NotificationChannel, ChannelTemplateDefinition>
> = {
  PAYMENT_COMPLETED: {
    [NotificationChannel.SMS]: {
      body: 'PayLink: Payment {{paymentReference}} for {{billerName}} ({{totalAmount}} EGP) completed successfully.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'timestamp'],
    },
    [NotificationChannel.PUSH]: {
      body: 'Payment {{paymentReference}} ({{totalAmount}} EGP to {{billerName}}) is Completed.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'timestamp'],
    },
    [NotificationChannel.EMAIL]: {
      subject: 'PayLink Receipt — Payment {{paymentReference}} Completed',
      body: 'Your PayLink payment {{paymentReference}} to {{billerName}} for {{totalAmount}} EGP completed on {{timestamp}}.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'timestamp'],
    },
  },
  PAYMENT_FAILED: {
    [NotificationChannel.SMS]: {
      body: 'PayLink: Payment {{paymentReference}} failed ({{reason}}). Refund release is queued for recovery.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'reason'],
    },
    [NotificationChannel.PUSH]: {
      body: 'Payment {{paymentReference}} failed ({{reason}}).',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'reason'],
    },
    [NotificationChannel.EMAIL]: {
      subject: 'PayLink Alert — Payment {{paymentReference}} Failed',
      body: 'Your PayLink payment {{paymentReference}} ({{totalAmount}} EGP) failed: {{reason}}. Held funds recovery is queued.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'reason'],
    },
  },
  PAYMENT_REFUNDED: {
    [NotificationChannel.SMS]: {
      body: 'PayLink: Payment {{paymentReference}} failed ({{reason}}). Held funds ({{totalAmount}} EGP) were returned to your available balance.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'reason'],
    },
    [NotificationChannel.PUSH]: {
      body: 'Held funds ({{totalAmount}} EGP) for payment {{paymentReference}} were refunded to your wallet.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'reason'],
    },
    [NotificationChannel.EMAIL]: {
      subject: 'PayLink Refund Notice — Payment {{paymentReference}}',
      body: 'Payment {{paymentReference}} could not be completed ({{reason}}). {{totalAmount}} EGP has been returned to your available wallet balance.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'reason'],
    },
  },
  PAYMENT_UNKNOWN: {
    [NotificationChannel.SMS]: {
      body: 'PayLink: Payment {{paymentReference}} is processing. Final status is pending confirmation from {{billerName}}.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount'],
    },
    [NotificationChannel.PUSH]: {
      body: 'Payment {{paymentReference}} is pending confirmation from {{billerName}}.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount'],
    },
    [NotificationChannel.EMAIL]: {
      subject: 'PayLink Status Update — Payment {{paymentReference}} Pending',
      body: 'Your PayLink payment {{paymentReference}} ({{totalAmount}} EGP) is awaiting confirmation from {{billerName}}. Automatic status checks are scheduled.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount'],
    },
  },
  PAYMENT_OTP_REQUESTED: {
    [NotificationChannel.SMS]: {
      body: 'Your PayLink OTP to authorize bill payment {{paymentReference}} ({{totalAmount}} EGP for {{billerName}}) is {{otpCode}}.',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'otpCode'],
    },
    [NotificationChannel.PUSH]: {
      body: 'Authorization OTP requested for payment {{paymentReference}} ({{totalAmount}} EGP).',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'otpCode'],
    },
    [NotificationChannel.EMAIL]: {
      subject: 'PayLink Payment Authorization Code — {{paymentReference}}',
      body: 'Use OTP {{otpCode}} to authorize bill payment {{paymentReference}} ({{totalAmount}} EGP for {{billerName}}).',
      allowedVariables: ['paymentReference', 'billerName', 'totalAmount', 'otpCode'],
    },
  },
  REFUND_COMPLETED: {
    [NotificationChannel.SMS]: {
      body: 'Refund of {{refundAmount}} EGP for completed payment {{paymentReference}} has been credited to your wallet (service fee retained per policy).',
      allowedVariables: ['paymentReference', 'refundAmount'],
    },
    [NotificationChannel.PUSH]: {
      body: 'Refund of {{refundAmount}} EGP for payment {{paymentReference}} credited to your wallet.',
      allowedVariables: ['paymentReference', 'refundAmount'],
    },
    [NotificationChannel.EMAIL]: {
      subject: 'PayLink Refund Credited — {{paymentReference}}',
      body: 'A refund of {{refundAmount}} EGP for completed payment {{paymentReference}} has been credited to your wallet. Service fees are retained per policy.',
      allowedVariables: ['paymentReference', 'refundAmount'],
    },
  },
  DISPUTE_REJECTED: {
    [NotificationChannel.SMS]: {
      body: 'Your dispute ticket #{{ticketId}} was reviewed and rejected: {{reason}}',
      allowedVariables: ['ticketId', 'reason'],
    },
    [NotificationChannel.PUSH]: {
      body: 'Dispute ticket #{{ticketId}} was rejected: {{reason}}',
      allowedVariables: ['ticketId', 'reason'],
    },
    [NotificationChannel.EMAIL]: {
      subject: 'PayLink Dispute #{{ticketId}} Update',
      body: 'Your dispute ticket #{{ticketId}} was reviewed by Support and rejected. Reason: {{reason}}.',
      allowedVariables: ['ticketId', 'reason'],
    },
  },
};

const MAX_VARIABLE_LENGTH = 200;

function sanitizeTemplateValue(raw: unknown): string {
  if (raw === null || raw === undefined) {
    return '';
  }
  const cleaned = Array.from(String(raw))
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code < 32 || code === 127 ? ' ' : ch;
    })
    .join('');
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, MAX_VARIABLE_LENGTH);
}

function interpolate(
  template: string,
  variables: Record<string, string>,
  allowed: ReadonlySet<string>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    if (!allowed.has(key)) {
      return '';
    }
    return sanitizeTemplateValue(variables[key] ?? '');
  });
}

@Injectable()
export class NotificationTemplateEngine {
  render(
    templateKey: NotificationTemplateKey,
    channel: NotificationChannel,
    variables: Record<string, string>,
  ): RenderedNotificationTemplate {
    const channelMap = TEMPLATE_CATALOG[templateKey];
    const definition = channelMap[channel];
    const allowed = new Set(definition.allowedVariables);

    const body = interpolate(definition.body, variables, allowed);
    const subject = definition.subject
      ? interpolate(definition.subject, variables, allowed)
      : undefined;

    return subject !== undefined ? { subject, body } : { body };
  }
}
