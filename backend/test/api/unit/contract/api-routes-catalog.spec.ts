import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from '../../fixtures/test-step.fixture.js';
import {
  API_PREFIX,
  EXPECTED_CONTROLLER_PREFIXES,
} from '../../resources/test-data/api-routes.data.js';

const SRC_DIR = resolve(process.cwd(), 'src');

function collectControllerFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'generated') {
        results.push(...collectControllerFiles(full));
      }
    } else if (entry.name.endsWith('.controller.ts')) {
      results.push(full);
    }
  }
  return results.sort();
}

test.describe('API Unit — 02 Contract / Controller Route Inventory Suite', () => {
  test('[TC-API-UNIT-03] Discovers all 17 backend controllers matching the expected route prefixes', async () => {
    const controllerFiles = await test.step(
      'Step 1: Recursively scan src/ for *.controller.ts files',
      () => collectControllerFiles(SRC_DIR),
    );

    const extractedPrefixes = await test.step(
      'Step 2: Extract @Controller(...) route prefixes from source files',
      () =>
        controllerFiles.map((file) => {
          const content = readFileSync(file, 'utf8');
          const match = content.match(/@Controller\(\s*(?:'([^']*)'|"([^"]*)")?\s*\)/);
          return match?.[1] ?? match?.[2] ?? '';
        }),
    );

    await test.step(
      'Step 3: Verify exact 17 controllers and expected prefix catalog',
      () => {
        expect(controllerFiles).toHaveLength(
          EXPECTED_CONTROLLER_PREFIXES.length,
        );
        expect([...extractedPrefixes].sort()).toEqual(
          [...EXPECTED_CONTROLLER_PREFIXES].sort(),
        );
      },
    );
  });

  test('[TC-API-UNIT-04] Configures global /api/v1 prefix while excluding infrastructure endpoints', async () => {
    const appSetupSource = await test.step(
      'Step 1: Read src/app.setup.ts bootstrap configuration',
      () => readFileSync(join(SRC_DIR, 'app.setup.ts'), 'utf8'),
    );

    await test.step(
      'Step 2: Assert api/v1 global prefix, health/db exclusion, validation pipe, interceptor, and filter',
      () => {
        expect(API_PREFIX).toBe('/api/v1');
        expect(appSetupSource).toContain("setGlobalPrefix('api/v1'");
        expect(appSetupSource).toContain("path: 'health/db'");
        expect(appSetupSource).toContain('createAppValidationPipe');
        expect(appSetupSource).toContain('ApiResponseInterceptor');
        expect(appSetupSource).toContain('SafeHttpExceptionFilter');
      },
    );
  });
});
