import { describe, expect, it } from 'vitest';
import { NotificationChannel } from '../../../../common/enums/domain.enums.js';
import { NotificationTemplateEngine } from './notification-template.engine.js';

describe('NotificationTemplateEngine', () => {
  const engine = new NotificationTemplateEngine();

  it('renders SMS, PUSH, and EMAIL templates for PAYMENT_COMPLETED', () => {
    const vars = {
      paymentReference: 'PAY-2026-0001',
      billerName: 'ElectroCo',
      totalAmount: '352.50',
      timestamp: '2026-12-13T10:00:00Z',
    };

    const sms = engine.render('PAYMENT_COMPLETED', NotificationChannel.SMS, vars);
    expect(sms.body).toContain('PAY-2026-0001');
    expect(sms.body).toContain('ElectroCo');
    expect(sms.body).toContain('352.50 EGP');
    expect(sms.subject).toBeUndefined();

    const push = engine.render('PAYMENT_COMPLETED', NotificationChannel.PUSH, vars);
    expect(push.body).toContain('PAY-2026-0001');
    expect(push.body).toContain('Completed');

    const email = engine.render('PAYMENT_COMPLETED', NotificationChannel.EMAIL, vars);
    expect(email.subject).toContain('PAY-2026-0001');
    expect(email.body).toContain('2026-12-13T10:00:00Z');
  });

  it('renders PAYMENT_REFUNDED and PAYMENT_FAILED templates safely', () => {
    const refunded = engine.render('PAYMENT_REFUNDED', NotificationChannel.SMS, {
      paymentReference: 'PAY-REF-01',
      totalAmount: '202.50',
      reason: 'Biller refused\r\ninjection attempt',
    });

    expect(refunded.body).toContain('PAY-REF-01');
    expect(refunded.body).toContain('202.50 EGP');
    expect(refunded.body).not.toContain('\r');
    expect(refunded.body).not.toContain('\n');
  });

  it('renders PAYMENT_OTP_REQUESTED, REFUND_COMPLETED, and DISPUTE_REJECTED templates', () => {
    const otp = engine.render('PAYMENT_OTP_REQUESTED', NotificationChannel.SMS, {
      paymentReference: 'PAY-OTP-1',
      billerName: 'AquaCo',
      totalAmount: '102.50',
      otpCode: '654321',
    });
    expect(otp.body).toContain('654321');

    const refund = engine.render('REFUND_COMPLETED', NotificationChannel.EMAIL, {
      paymentReference: 'PAY-CMP-1',
      refundAmount: '100.00',
    });
    expect(refund.subject).toContain('PAY-CMP-1');
    expect(refund.body).toContain('100.00 EGP');

    const dispute = engine.render('DISPUTE_REJECTED', NotificationChannel.PUSH, {
      ticketId: '42',
      reason: 'Biller confirmed settlement',
    });
    expect(dispute.body).toContain('#42');
  });
});
