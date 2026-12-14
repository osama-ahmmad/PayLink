import {
  runInTestContext,
  test,
} from '../../fixtures/test-step.fixture.js';

test.describe('Database Unit — 01 Fixtures / Dynamic Step Runner Suite', () => {
  test('[TC-DB-UNIT-01] Logs start, pass, timing, and footer dynamically for every step', async () => {
    const capturedLines: string[] = [];

    await test.step('Step 1: Execute two passing steps inside a tracked test context', async () => {
      const output = await runInTestContext(
        '[TC-SAMPLE-PASS] Sample Passing Case',
        async () => {
          const base = await test.step('Step 1: Compute base value', () => 10);
          return test.step('Step 2: Add offset value', () =>
            Promise.resolve(base + 5),
          );
        },
        (line) => capturedLines.push(line),
      );
      expect(output).toBe(15);
    });

    await test.step('Step 2: Verify header, step markers, and completion summary were logged', () => {
      expect(capturedLines[0]).toContain('[TC-SAMPLE-PASS]');
      expect(
        capturedLines.some((l) => l.includes('▶ Step 1: Compute base value')),
      ).toBe(true);
      expect(
        capturedLines.some((l) => l.includes('✔ Step 1: Compute base value')),
      ).toBe(true);
      expect(
        capturedLines.some((l) => l.includes('▶ Step 2: Add offset value')),
      ).toBe(true);
      expect(
        capturedLines.some((l) => l.includes('✔ Step 2: Add offset value')),
      ).toBe(true);
      expect(capturedLines.at(-1)).toContain('(2 steps,');
    });
  });

  test('[TC-DB-UNIT-02] Logs the exact failing step title and error reason before rethrowing', async () => {
    const capturedLines: string[] = [];

    await test.step('Step 1: Run a passing step followed by a failing step', async () => {
      await expect(
        runInTestContext(
          '[TC-SAMPLE-FAIL] Sample Failing Case',
          async () => {
            await test.step('Step 1: Prepare inputs', () => true);
            await test.step('Step 2: Execute failing query', () => {
              throw new Error('CHECK constraint violated');
            });
          },
          (line) => capturedLines.push(line),
        ),
      ).rejects.toThrow('CHECK constraint violated');
    });

    await test.step('Step 2: Verify failure marker pinpoints Step 2 and the exact reason', () => {
      expect(
        capturedLines.some((l) =>
          l.includes('✖ Step 2: Execute failing query — FAILED'),
        ),
      ).toBe(true);
      expect(
        capturedLines.some((l) => l.includes('CHECK constraint violated')),
      ).toBe(true);
      expect(capturedLines.at(-1)).toContain(
        'failed at "Step 2: Execute failing query"',
      );
    });
  });
});
