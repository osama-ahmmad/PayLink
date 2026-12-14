import { extractIndexNamesFromExplainPlan } from '../../fixtures/db-introspection.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';

test.describe('Database Unit — 04 Invariants / EXPLAIN JSON Plan Parser Suite', () => {
  test('[TC-DB-UNIT-11] Extracts index names from nested Bitmap Index Scan and Index Only Scan nodes', async () => {
    const sampleExplain = await test.step(
      'Step 1: Construct nested PostgreSQL EXPLAIN JSON payload',
      () => [
        {
          'QUERY PLAN': [
            {
              Plan: {
                'Node Type': 'Limit',
                Plans: [
                  {
                    'Node Type': 'Sort',
                    Plans: [
                      {
                        'Node Type': 'Bitmap Heap Scan',
                        Plans: [
                          {
                            'Node Type': 'Bitmap Index Scan',
                            'Index Name':
                              'ledger_entries_ledger_account_id_created_at_idx',
                          },
                        ],
                      },
                    ],
                  },
                  {
                    'Node Type': 'Index Only Scan',
                    'Index Name': 'payments_payer_wallet_id_created_at_idx',
                  },
                ],
              },
            },
          ],
        },
      ],
    );

    const indexes = await test.step(
      'Step 2: Parse sorted index names from EXPLAIN plan tree',
      () => extractIndexNamesFromExplainPlan(sampleExplain),
    );

    await test.step('Step 3: Verify both expected composite indexes were extracted', () => {
      expect(indexes).toEqual([
        'ledger_entries_ledger_account_id_created_at_idx',
        'payments_payer_wallet_id_created_at_idx',
      ]);
    });
  });

  test('[TC-DB-UNIT-12] Returns an empty array for sequential scan plans without index usage', async () => {
    const seqScanExplain = await test.step(
      'Step 1: Build Seq Scan EXPLAIN JSON payload',
      () => [
        {
          'QUERY PLAN': [
            {
              Plan: {
                'Node Type': 'Seq Scan',
                'Relation Name': 'ledger_entries',
              },
            },
          ],
        },
      ],
    );

    await test.step('Step 2: Verify zero index names are extracted', () => {
      expect(extractIndexNamesFromExplainPlan(seqScanExplain)).toEqual([]);
    });
  });

  test('[TC-DB-UNIT-13] Handles null, primitive, and empty payloads safely without throwing', async () => {
    await test.step('Step 1: Pass null, undefined, empty array, and primitive string to parser', () => {
      expect(extractIndexNamesFromExplainPlan(null)).toEqual([]);
      expect(extractIndexNamesFromExplainPlan(undefined)).toEqual([]);
      expect(extractIndexNamesFromExplainPlan([])).toEqual([]);
      expect(extractIndexNamesFromExplainPlan('unexpected')).toEqual([]);
    });
  });
});
