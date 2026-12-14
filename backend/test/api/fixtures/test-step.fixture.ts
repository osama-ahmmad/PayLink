import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Playwright-style dynamic `test.describe` / `test` / `test.step` fixture
 * built on top of Vitest for PayLink API Testing suites.
 *
 * Prints every step dynamically to the terminal as it executes, passes, or
 * fails (with timing in ms and exact failure reason) for immediate debugging.
 */

export type ApiStepLogWriter = (line: string) => void;

interface ActiveApiTestState {
  readonly label: string;
  readonly writer: ApiStepLogWriter;
  readonly startedAt: number;
  stepCount: number;
  headerPrinted: boolean;
}

const activeApiTestStorage = new AsyncLocalStorage<ActiveApiTestState>();

const defaultWriter: ApiStepLogWriter = (line: string) => {
  if (process.env.SILENT_API_STEPS === 'true') {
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

async function executeApiStep<T>(
  title: string,
  action: () => Promise<T> | T,
  writerOverride?: ApiStepLogWriter,
): Promise<T> {
  const state = activeApiTestStorage.getStore();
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

export async function runInApiTestContext<T>(
  label: string,
  fn: () => Promise<T> | T,
  writer: ApiStepLogWriter = defaultWriter,
): Promise<T> {
  const state: ActiveApiTestState = {
    label,
    writer,
    startedAt: Date.now(),
    stepCount: 0,
    headerPrinted: false,
  };

  return activeApiTestStorage.run(state, async () => {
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

function registerApiTest(
  name: string,
  fn: () => Promise<void> | void,
  timeout?: number,
): void {
  it(
    name,
    async () => {
      await runInApiTestContext(name, fn);
    },
    timeout,
  );
}

export const test = Object.assign(registerApiTest, {
  describe,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  step: executeApiStep,
});
