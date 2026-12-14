import {
  assertErrorEnvelope,
  assertNoSensitiveFields,
  assertSuccessEnvelope,
} from '../../fixtures/api-client.fixture.js';
import {
  runInApiTestContext,
  test,
} from '../../fixtures/test-step.fixture.js';

test.describe('API Unit — 01 Fixtures / Step Runner & Envelope Helpers Suite', () => {
  test('[TC-API-UNIT-01] Logs dynamic step start, pass, and failure diagnostics accurately', async () => {
    const captured: string[] = [];

    await test.step('Step 1: Execute passing steps inside tracked API test context', async () => {
      await runInApiTestContext(
        '[TC-API-SAMPLE] Passing API Flow',
        async () => {
          await test.step('Step 1: Send request', () => 200);
          await test.step('Step 2: Validate JSON body', () => true);
        },
        (line) => captured.push(line),
      );
    });

    await test.step('Step 2: Verify header, step markers, and completion summary', () => {
      expect(captured[0]).toContain('[TC-API-SAMPLE]');
      expect(captured.some((l) => l.includes('▶ Step 1: Send request'))).toBe(
        true,
      );
      expect(captured.some((l) => l.includes('✔ Step 2: Validate JSON body'))).toBe(
        true,
      );
      expect(captured.at(-1)).toContain('(2 steps,');
    });
  });

  test('[TC-API-UNIT-02] Validates success/error envelopes and catches leaked sensitive fields', async () => {
    await test.step('Step 1: Assert valid success and error envelopes pass validation', () => {
      const ok = assertSuccessEnvelope({ success: true, data: { id: '1' } });
      expect(ok.data).toEqual({ id: '1' });

      const err = assertErrorEnvelope(
        {
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Invalid input' },
        },
        'VALIDATION_ERROR',
      );
      expect(err.error.code).toBe('VALIDATION_ERROR');
    });

    await test.step('Step 2: Verify assertNoSensitiveFields allows safe payloads and throws on passwordHash leak', () => {
      expect(() =>
        assertNoSensitiveFields({ id: '1', email: 'safe@paylink.test' }),
      ).not.toThrow();

      expect(() =>
        assertNoSensitiveFields({
          data: { user: { id: '1', passwordHash: 'secret-hash' } },
        }),
      ).toThrow(/Sensitive field "passwordHash" leaked/);
    });
  });
});
