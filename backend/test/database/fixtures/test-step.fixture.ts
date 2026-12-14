import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Playwright-style dynamic `test.describe` / `test` / `test.step` fixture
 * built on top of Vitest for PayLink Database Testing suites.
 *
 * Prints every step dynamically to the terminal as it executes, passes, or
 * fails (with timing in ms and exact failure reason) so debugging pinpoints
 * the exact failing step immediately.
 */

export type StepLogWriter = (line: string) => void;

interface ActiveTestState {
  readonly label: string;
  readonly writer: StepLogWriter;
  readonly startedAt: number;
  stepCount: number;
  headerPrinted: boolean;
}

const activeTestStorage = new AsyncLocalStorage<ActiveTestState>();

const defaultWriter: StepLogWriter = (line: string) => {
  if (process.env.SILENT_DB_STEPS === 'true') {
    return;
  }
  process.stdout.write(`${line}\n`);
};

function formatErrorReason(error: unknown): string {
  if (error instanceof Error) {
    const firstLine = error.message
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find((part) => part.length > 0);
    return firstLine ?? error.name;
  }
  return String(error);
}

/**
 * Executes a single named step and prints dynamic live progress to the terminal.
 */
async function executeStep<T>(
  title: string,
  action: () => Promise<T> | T,
  writerOverride?: StepLogWriter,
): Promise<T> {
  const state = activeTestStorage.getStore();
  const writer = writerOverride ?? state?.writer ?? defaultWriter;

  if (state && !state.headerPrinted) {
    state.headerPrinted = true;
    writer(`\n┌─ ${state.label}`);
  }

  if (state) {
    state.stepCount += 1;
  }

  const prefix = state ? '│  ' : '';
  const stepStart = Date.now();
  writer(`${prefix}▶ ${title}`);

  try {
    const result = await action();
    const elapsed = Date.now() - stepStart;
    writer(`${prefix}✔ ${title} (${elapsed}ms)`);
    return result;
  } catch (error) {
    const elapsed = Date.now() - stepStart;
    const reason = formatErrorReason(error);
    writer(`${prefix}✖ ${title} — FAILED (${elapsed}ms): ${reason}`);
    if (state) {
      writer(`└─ ✖ ${state.label} failed at "${title}"`);
    }
    throw error;
  }
}

/**
 * Runs an arbitrary callback inside an active step-tracking context (useful
 * for unit-testing the step runner itself with a custom log writer).
 */
export async function runInTestContext<T>(
  label: string,
  fn: () => Promise<T> | T,
  writer: StepLogWriter = defaultWriter,
): Promise<T> {
  const state: ActiveTestState = {
    label,
    writer,
    startedAt: Date.now(),
    stepCount: 0,
    headerPrinted: false,
  };

  return activeTestStorage.run(state, async () => {
    const result = await fn();
    if (state.headerPrinted) {
      const totalElapsed = Date.now() - state.startedAt;
      state.writer(
        `└─ ✔ ${state.label} (${state.stepCount} steps, ${totalElapsed}ms)`,
      );
    }
    return result;
  });
}

function registerTest(
  name: string,
  fn: () => Promise<void> | void,
  timeout?: number,
): void {
  it(
    name,
    async () => {
      await runInTestContext(name, fn);
    },
    timeout,
  );
}

/**
 * Playwright-style `test` helper backed by Vitest globals.
 *
 * Usage:
 * ```ts
 * test.describe('Suite Name', () => {
 *   test('[TC-DB-01] Verify invariant', async () => {
 *     await test.step('Step 1: Seed test data', async () => { ... });
 *     await test.step('Step 2: Assert expected result', async () => { ... });
 *   });
 * });
 * ```
 */
export const test = Object.assign(registerTest, {
  describe,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  step: executeStep,
});
