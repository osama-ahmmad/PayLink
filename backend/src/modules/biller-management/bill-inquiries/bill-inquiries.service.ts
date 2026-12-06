import { Injectable, NotImplementedException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { FeesService } from '../../wallet-financial/fees/fees.service.js';
import { BillersService } from '../billers/billers.service.js';
import type { CreateBillInquiryDto } from './dto/create-bill-inquiry.dto.js';

/**
 * Bill inquiry domain service (FR-08, US-11, US-12, APR-07).
 *
 * Owns: bill_inquiries.
 * Every inquiry requires a valid active Biller (billerId NOT NULL).
 */
@Injectable()
export class BillInquiriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billersService: BillersService,
    private readonly feesService: FeesService,
  ) {}

  async inquireBill(
    _requester: AuthenticatedUser,
    _dto: CreateBillInquiryDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'BillInquiriesService.inquireBill is ready for sprint implementation',
    );
  }

  async findByReference(_inquiryReference: string): Promise<unknown> {
    throw new NotImplementedException(
      'BillInquiriesService.findByReference is ready for sprint implementation',
    );
  }
}
