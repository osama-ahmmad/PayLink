import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from '../../fixtures/test-step.fixture.js';
import { EXPECTED_JMETER_PLANS } from '../../resources/test-data/performance-thresholds.data.js';

const JMETER_SUITES_DIR = resolve(
  process.cwd(),
  'test/performance/jmeter/suites',
);

test.describe('Performance Unit — 03 JMeter Plans / XML Structure & Assertions Audit Suite', () => {
  test('[TC-PERF-UNIT-05] Contains all 3 valid JMeter 5.6 .jmx plans with ThreadGroup, CSVDataSet, Samplers & Assertions', async () => {
    await test.step('Step 1: Verify all 3 modular .jmx files exist', () => {
      for (const planPath of EXPECTED_JMETER_PLANS) {
        expect(existsSync(resolve(JMETER_SUITES_DIR, planPath))).toBe(true);
      }
    });

    await test.step(
      'Step 2: Verify XML declaration, balanced jmeterTestPlan tags, ThreadGroup, CSVDataSet, HTTPSamplerProxy, and ResponseAssertion',
      () => {
        for (const planPath of EXPECTED_JMETER_PLANS) {
          const xml = readFileSync(resolve(JMETER_SUITES_DIR, planPath), 'utf8');
          expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(
            true,
          );
          expect(xml).toContain('<jmeterTestPlan');
          expect(xml).toContain('</jmeterTestPlan>');
          expect(xml).toContain('<ThreadGroup');
          expect(xml).toContain('<CSVDataSet');
          expect(xml).toContain('<HTTPSamplerProxy');
          expect(xml).toContain('<ResponseAssertion');
          expect(xml).toContain('Step 1:');
        }
      },
    );
  });

  test('[TC-PERF-UNIT-06] Configures NFR-PERF-01 throughput/duration assertions and NFR-CORR-01 Synchronizing Timer', async () => {
    await test.step(
      'Step 1: Assert paylink-load-100rps.jmx configures 6000/min (100 req/s) ConstantThroughputTimer, 200ms DurationAssertion & UUID Idempotency-Key',
      () => {
        const loadXml = readFileSync(
          resolve(JMETER_SUITES_DIR, '02-load-nfr-perf-01/paylink-load-100rps.jmx'),
          'utf8',
        );
        expect(loadXml).toContain('<ConstantThroughputTimer');
        expect(loadXml).toContain('<value>6000.0</value>');
        expect(loadXml).toContain('<DurationAssertion');
        expect(loadXml).toContain('<stringProp name="DurationAssertion.duration">200</stringProp>');
        expect(loadXml).toContain('jm-pay-${__UUID()}');
      },
    );

    await test.step(
      'Step 2: Assert paylink-concurrency-stress.jmx uses SyncTimer barrier and shared Idempotency-Key',
      () => {
        const stressXml = readFileSync(
          resolve(
            JMETER_SUITES_DIR,
            '03-stress-concurrency/paylink-concurrency-stress.jmx',
          ),
          'utf8',
        );
        expect(stressXml).toContain('<SyncTimer');
        expect(stressXml).toContain('${SHARED_IDEM_KEY}');
      },
    );
  });
});
