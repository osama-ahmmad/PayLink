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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import {
  ApiPaginatedResponse,
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import { BillInquiryResponseModel } from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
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
@ApiTags('Bill Inquiries')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Controller('bill-inquiries')
export class BillInquiriesController {
  constructor(private readonly billInquiriesService: BillInquiriesService) {}

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Execute a live utility bill inquiry (Customer / Agent)',
    description:
      'Validates input parameters against the biller schema, calls the biller protocol adapter (`ElectroCo`, `AquaCo`, `TopUpNet`, `NetCo`), calculates applicable service fees/promotions, persists the `BillInquiry` (`APR-07`), and returns outstanding amount, fee, and total due (`FR-08`, `FR-15`, `US-11`, `US-12`).',
  })
  @ApiSuccessResponse(BillInquiryResponseModel, {
    status: 201,
    description: 'Bill inquiry executed and persisted',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 422, 502, 503, 504])
  inquireBill(
    @CurrentUser() requester: AuthenticatedUser,
    @Body() dto: CreateBillInquiryDto,
  ): Promise<BillInquiryResponseDto> {
    return this.billInquiriesService.inquireBill(requester, dto);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @Get('me')
  @ApiOperation({
    summary: 'List own bill inquiries (Customer / Agent)',
    description:
      'Returns paginated bill inquiries created by the authenticated `CUSTOMER` or `AGENT` (`FR-08`, `APR-07`).',
  })
  @ApiPaginatedResponse(BillInquiryResponseModel, {
    description: 'Paginated list of bill inquiries returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listMyInquiries(
    @CurrentUser() requester: AuthenticatedUser,
    @Query() query: ListBillInquiriesQueryDto,
  ): Promise<PaginatedResult<BillInquiryResponseDto>> {
    return this.billInquiriesService.listMyInquiries(requester, query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get('reference/:inquiryReference')
  @ApiOperation({
    summary: 'Get bill inquiry by reference',
    description:
      'Looks up a bill inquiry by its unique `inquiryReference` (`FR-08`, `UC-12`). Accessible to the inquiry owner, `SUPPORT`, or `ADMIN`.',
  })
  @ApiParam({
    name: 'inquiryReference',
    description: 'Unique PayLink bill inquiry reference',
    example: 'INQ-20261217-0001',
  })
  @ApiSuccessResponse(BillInquiryResponseModel, {
    status: 200,
    description: 'Bill inquiry returned',
  })
  @ApiStandardErrorResponses([401, 403, 404])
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
  @ApiOperation({
    summary: 'Get bill inquiry by ID',
    description:
      'Retrieves a bill inquiry by BigInt ID (`FR-08`, `APR-07`, `UC-12`). Accessible to the inquiry owner, `SUPPORT`, or `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Bill inquiry ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '401',
  })
  @ApiSuccessResponse(BillInquiryResponseModel, {
    status: 200,
    description: 'Bill inquiry returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  getInquiryById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<BillInquiryResponseDto> {
    return this.billInquiriesService.getInquiryByIdForRequester(id, requester);
  }
}
