import { HttpStatus, Injectable } from '@nestjs/common';
import type { BillerProtocol } from '../../../../common/enums/domain.enums.js';
import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../../common/biller-integration.exception.js';
import type { BillerAdapter } from '../interfaces/biller-adapter.interface.js';
import { AquaCoAdapter } from './aquaco.adapter.js';
import { ElectroCoAdapter } from './electroco.adapter.js';
import { NetCoAdapter } from './netco.adapter.js';
import { TopUpNetAdapter } from './topupnet.adapter.js';

export interface BillerAdapterLookupTarget {
  readonly code: string;
  readonly protocol: BillerProtocol;
}

/**
 * Factory resolving the concrete `BillerAdapter` for a given biller
 * (FR-15, NFR-MOD-01, NFR-RESI-01, requirements.md §5.1 Adapter & Factory).
 *
 * Resolution precedence:
 * 1. Exact biller-code match (`adapter.supports(biller.code)`).
 * 2. Documented protocol match (`adapter.protocol === biller.protocol`) so new
 *    administratively configured billers on a supported protocol work without
 *    modifying core payment or ledger modules (`NFR-MOD-01`).
 */
@Injectable()
export class BillerAdapterFactory {
  private readonly adapters: readonly BillerAdapter[];

  constructor(
    electroCoAdapter: ElectroCoAdapter,
    aquaCoAdapter: AquaCoAdapter,
    topUpNetAdapter: TopUpNetAdapter,
    netCoAdapter: NetCoAdapter,
  ) {
    this.adapters = [
      electroCoAdapter,
      aquaCoAdapter,
      topUpNetAdapter,
      netCoAdapter,
    ];
  }

  resolveAdapter(target: BillerAdapterLookupTarget): BillerAdapter {
    const byCode = this.adapters.find((adapter) =>
      adapter.supports(target.code),
    );
    if (byCode) {
      return byCode;
    }

    const byProtocol = this.adapters.find(
      (adapter) => adapter.protocol === target.protocol,
    );
    if (byProtocol) {
      return byProtocol;
    }

    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_ADAPTER_NOT_FOUND,
      `No biller integration adapter is registered for "${target.code}" (${target.protocol})`,
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  listRegisteredAdapters(): readonly BillerAdapter[] {
    return this.adapters;
  }
}
