#!/usr/bin/env node
/**
 * Performance Test Pool Seeder for both k6 and Apache JMeter.
 *
 * Registers N isolated customer accounts against a live PayLink server,
 * logs them in, funds each wallet via simulated card top-up, discovers an
 * active biller (e.g., ELECTROCO), and exports:
 *   - test/performance/resources/test-data/generated-perf-users.json (for k6)
 *   - test/performance/resources/test-data/generated-jmeter-users.csv (for JMeter)
 *
 * Usage:
 *   PERF_BASE_URL=http://127.0.0.1:3000 PERF_USER_COUNT=25 npm run perf:seed
 */

import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DATA_DIR = resolve(__dirname, '../resources/test-data');

const BASE_URL = (process.env.PERF_BASE_URL ?? 'http://127.0.0.1:3000').replace(
  /\/$/,
  '',
);
const USER_COUNT = Math.max(1, Number(process.env.PERF_USER_COUNT ?? '20'));
const TOP_UP_AMOUNT = process.env.PERF_TOPUP_AMOUNT ?? '5000.00';
const PASSWORD = process.env.PERF_USER_PASSWORD ?? 'PayLinkPerf!2026';

async function apiJson(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (!res.ok) {
    throw new Error(
      `HTTP ${res.status} on ${options.method ?? 'GET'} ${path}: ${text}`,
    );
  }
  return body;
}

async function main() {
  const runTag = randomBytes(3).toString('hex');
  console.log(`\n┌─ [PayLink Performance Pool Seeder]`);
  console.log(`│  ▶ Step 1: Verify server health at ${BASE_URL}/health/db`);
  await apiJson('/health/db');
  console.log(`│  ✔ Step 1: Server & PostgreSQL are healthy`);

  console.log(
    `│  ▶ Step 2: Register, authenticate & fund ${USER_COUNT} isolated performance users (${TOP_UP_AMOUNT} EGP each)`,
  );

  const users = [];
  let discoveredBillerId = process.env.PERF_BILLER_ID ?? '1';

  for (let i = 0; i < USER_COUNT; i++) {
    const suffix = String(Date.now() % 1000000).padStart(6, '0') + String(i).padStart(2, '0');
    const phoneNumber = `010${suffix.slice(-8)}`;
    const email = `perf-${runTag}-${i}@paylink.test`;

    const reg = await apiJson('/api/v1/users/register', {
      method: 'POST',
      body: JSON.stringify({
        phoneNumber,
        fullName: `Perf User ${runTag}-${i}`,
        password: PASSWORD,
        email,
      }),
    });

    const login = await apiJson('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber, password: PASSWORD }),
    });
    const accessToken = login.data.accessToken;

    await apiJson('/api/v1/wallets/me/top-ups/card', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Idempotency-Key': `perf-seed-${runTag}-${i}`,
      },
      body: JSON.stringify({
        amount: TOP_UP_AMOUNT,
        cardPan: '4242424242424242',
        expiryMonth: 12,
        expiryYear: 2029,
        cvv: '123',
      }),
    });

    if (i === 0 && !process.env.PERF_BILLER_ID) {
      const billers = await apiJson('/api/v1/billers?page=1&limit=20', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const active =
        billers.data?.find((b) => b.code === 'ELECTROCO') ??
        billers.data?.find((b) => b.status === 'ACTIVE');
      if (active?.id) {
        discoveredBillerId = String(active.id);
      }
    }

    users.push({
      userId: String(reg.data.id),
      walletId: String(reg.data.walletId),
      phoneNumber,
      password: PASSWORD,
      email,
      accessToken,
      billerId: discoveredBillerId,
      billReference: `MTR-PERF-${runTag}-${i}`,
    });
  }

  console.log(
    `│  ✔ Step 2: Provisioned ${users.length} funded users (target billerId=${discoveredBillerId})`,
  );

  const jsonPath = resolve(TEST_DATA_DIR, 'generated-perf-users.json');
  const csvPath = resolve(TEST_DATA_DIR, 'generated-jmeter-users.csv');

  console.log(`│  ▶ Step 3: Export k6 JSON and JMeter CSV datasets`);
  writeFileSync(jsonPath, JSON.stringify({ baseUrl: BASE_URL, users }, null, 2));

  const csvLines = [
    'phoneNumber,password,email,accessToken,walletId,billerId,billReference',
    ...users.map((u) =>
      [
        u.phoneNumber,
        u.password,
        u.email,
        u.accessToken,
        u.walletId,
        u.billerId,
        u.billReference,
      ].join(','),
    ),
  ];
  writeFileSync(csvPath, `${csvLines.join('\n')}\n`);

  console.log(`│  ✔ Step 3: Wrote ${jsonPath}`);
  console.log(`│  ✔ Step 3: Wrote ${csvPath}`);
  console.log(`└─ ✔ [PayLink Performance Pool Seeder] Ready for k6 and JMeter\n`);
}

main().catch((err) => {
  console.error(`✖ [PayLink Performance Pool Seeder] FAILED: ${err.message}`);
  process.exit(1);
});
