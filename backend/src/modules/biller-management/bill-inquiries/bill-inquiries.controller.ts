import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import { BillInquiriesService } from './bill-inquiries.service.js';
import {
  ListBillInquiriesQueryDto,
  type BillInquiryResponseDto,
} from './dto/bill-inquiry-response.dto.js';
import { CreateBillInquiryDto } from './dto/create-bill-inquiry.dto.js';

/**
 * Bill Inquiry HTTP controller (FR-08, US-11, US-12, APR-07, UC-01, UC-02).
 *
 * Mounted under `/api/v1/bill-inquiries`.
 * Protected by global `BearerAuthGuard` and `RolesGuard`.
 */
@Controller('bill-inquiries')
export class BillInquiriesController {
  constructor(private readonly billInquiriesService: BillInquiriesService) {}

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  inquireBill(
    @CurrentUser() requester: AuthenticatedUser,
    @Body() dto: CreateBillInquiryDto,
  ): Promise<BillInquiryResponseDto> {
    return this.billInquiriesService.inquireBill(requester, dto);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Get('me')
  listMyInquiries(
    @CurrentUser() requester: AuthenticatedUser,
    @Query() query: ListBillInquiriesQueryDto,
  ): Promise<PaginatedResult<BillInquiryResponseDto>> {
    return this.billInquiriesService.listMyInquiries(requester, query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get('reference/:inquiryReference')
  getInquiryByReference(
    @Param('inquiryReference') inquiryReference: string,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<BillInquiryResponseDto> {
    return this.billInquiriesService.getInquiryByReferenceForRequester(
      inquiryReference,
      requester,
    );
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get(':id')
  getInquiryById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<BillInquiryResponseDto> {
    return this.billInquiriesService.getInquiryByIdForRequester(id, requester);
  }
}
