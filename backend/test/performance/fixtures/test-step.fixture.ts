import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Playwright-style dynamic `test.describe` / `test` / `test.step` fixture
 * for PayLink Performance Testing unit validation suites.
 */

export type PerfStepLogWriter = (line: string) => void;

interface ActivePerfTestState {
  readonly label: string;
  readonly writer: PerfStepLogWriter;
  readonly startedAt: number;
  stepCount: number;
  headerPrinted: boolean;
}

const activePerfTestStorage = new AsyncLocalStorage<ActivePerfTestState>();

const defaultWriter: PerfStepLogWriter = (line: string) => {
  if (process.env.SILENT_PERF_STEPS === 'true') {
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

async function executePerfStep<T>(
  title: string,
  action: () => Promise<T> | T,
  writerOverride?: PerfStepLogWriter,
): Promise<T> {
  const state = activePerfTestStorage.getStore();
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

export async function runInPerfTestContext<T>(
  label: string,
  fn: () => Promise<T> | T,
  writer: PerfStepLogWriter = defaultWriter,
): Promise<T> {
  const state: ActivePerfTestState = {
    label,
    writer,
    startedAt: Date.now(),
    stepCount: 0,
    headerPrinted: false,
  };

  return activePerfTestStorage.run(state, async () => {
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

function registerPerfTest(
  name: string,
  fn: () => Promise<void> | void,
  timeout?: number,
): void {
  it(
    name,
    async () => {
      await runInPerfTestContext(name, fn);
    },
    timeout,
  );
}

export const test = Object.assign(registerPerfTest, {
  describe,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  step: executePerfStep,
});
