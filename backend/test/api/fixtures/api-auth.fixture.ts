import {
  AccountStatus,
  KycStatus,
  UserRole,
  VerificationTier,
} from '../../../src/common/enums/domain.enums.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';
import { AUTH_USERS_TEST_DATA } from '../resources/test-data/api-payloads.data.js';
import { API_ROUTES } from '../resources/test-data/api-routes.data.js';
import type { ApiTestContext } from './api-app.fixture.js';
import {
  assertSuccessEnvelope,
  PayLinkApiClient,
} from './api-client.fixture.js';

export type ApiTestIds = ReturnType<typeof createE2eTestIds>;

export interface AuthenticatedPersona {
  readonly id: string;
  readonly userId: bigint;
  readonly phoneNumber: string;
  readonly email: string;
  readonly role: UserRole;
  readonly walletId: string | null;
  readonly token: string;
}

export interface ApiPersonaBundle {
  readonly ids: ApiTestIds;
  readonly client: PayLinkApiClient;
  readonly password: string;
  readonly admin: AuthenticatedPersona;
  readonly support: AuthenticatedPersona;
  readonly agent: AuthenticatedPersona;
  readonly customerA: AuthenticatedPersona;
  readonly customerB: AuthenticatedPersona;
}

async function loginPersona(
  client: PayLinkApiClient,
  phoneNumber: string,
  password: string,
): Promise<string> {
  const res = await client.post(API_ROUTES.auth.login, {
    body: { phoneNumber, password },
  });
  expect(res.status).toBe(200);
  const envelope = assertSuccessEnvelope<{ accessToken: string }>(res.body);
  return envelope.data.accessToken;
}

/**
 * Seeds isolated ADMIN, SUPPORT, AGENT, CUSTOMER A, and CUSTOMER B accounts
 * (with real EGP wallets + ledger accounts for Agent/Customers) and logs each
 * persona in via `POST /api/v1/auth/login` to obtain real Bearer JWTs.
 */
export async function seedApiPersonas(
  ctx: ApiTestContext,
  prefix: string,
): Promise<ApiPersonaBundle> {
  const ids = createE2eTestIds(prefix);
  const client = new PayLinkApiClient(ctx.httpServer);
  const password = AUTH_USERS_TEST_DATA.validPassword;
  const passwordHash = await hashPassword(password);

  const createStaff = async (
    tag: string,
    role: typeof UserRole.ADMIN | typeof UserRole.SUPPORT,
  ): Promise<AuthenticatedPersona> => {
    const phoneNumber = ids.phoneNumber();
    const email = ids.email(tag);
    const user = await ctx.prisma.user.create({
      data: {
        phoneNumber,
        email,
        fullName: `${prefix} ${tag}`,
        passwordHash,
        role,
        verificationTier:
          role === UserRole.ADMIN
            ? VerificationTier.VERIFIED
            : VerificationTier.BASIC,
        status: AccountStatus.ACTIVE,
        kycStatus:
          role === UserRole.ADMIN ? KycStatus.VERIFIED : KycStatus.UNVERIFIED,
      },
    });
    const token = await loginPersona(client, phoneNumber, password);
    return {
      id: user.id.toString(),
      userId: user.id,
      phoneNumber,
      email,
      role,
      walletId: null,
      token,
    };
  };

  const registerCustomer = async (
    tag: string,
  ): Promise<AuthenticatedPersona> => {
    const phoneNumber = ids.phoneNumber();
    const email = ids.email(tag);
    const reg = await client.post(API_ROUTES.users.register, {
      body: {
        phoneNumber,
        fullName: `${prefix} ${tag}`,
        password,
        email,
      },
    });
    expect(reg.status).toBe(201);
    const env = assertSuccessEnvelope<{
      id: string;
      walletId: string | null;
    }>(reg.body);
    const token = await loginPersona(client, phoneNumber, password);
    return {
      id: env.data.id,
      userId: BigInt(env.data.id),
      phoneNumber,
      email,
      role: UserRole.CUSTOMER,
      walletId: env.data.walletId,
      token,
    };
  };

  const admin = await createStaff('admin', UserRole.ADMIN);
  const support = await createStaff('support', UserRole.SUPPORT);
  const customerA = await registerCustomer('customer-a');
  const customerB = await registerCustomer('customer-b');

  // Provision AGENT via official Admin endpoint so Wallet + LedgerAccounts are provisioned identically to production
  const agentPhone = ids.phoneNumber();
  const agentEmail = ids.email('agent');
  const agentCreate = await client.post(API_ROUTES.users.create, {
    token: admin.token,
    body: {
      phoneNumber: agentPhone,
      fullName: `${prefix} agent`,
      password,
      role: UserRole.AGENT,
      email: agentEmail,
    },
  });
  expect(agentCreate.status).toBe(201);
  const agentEnv = assertSuccessEnvelope<{
    id: string;
    walletId: string | null;
  }>(agentCreate.body);
  const agentToken = await loginPersona(client, agentPhone, password);
  const agent: AuthenticatedPersona = {
    id: agentEnv.data.id,
    userId: BigInt(agentEnv.data.id),
    phoneNumber: agentPhone,
    email: agentEmail,
    role: UserRole.AGENT,
    walletId: agentEnv.data.walletId,
    token: agentToken,
  };

  return {
    ids,
    client,
    password,
    admin,
    support,
    agent,
    customerA,
    customerB,
  };
}
