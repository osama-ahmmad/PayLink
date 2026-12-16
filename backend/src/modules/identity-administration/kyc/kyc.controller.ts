import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import {
  ApiPaginatedResponse,
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import { KycSubmissionResponseModel } from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../../../common/types/authenticated-user.interface.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import {
  ListKycSubmissionsQueryDto,
  ReviewKycSubmissionDto,
  SubmitKycDto,
  type KycSubmissionResponseDto,
} from './dto/kyc-submission.dto.js';
import { KycService } from './kyc.service.js';

/**
 * KYC verification HTTP controller (FR-02, US-02, US-03, UC-08, ASM-06, APR-09).
 *
 * Mounted under `/api/v1/kyc-submissions`.
 */
@ApiTags('KYC')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Controller('kyc-submissions')
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Roles(UserRole.CUSTOMER)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Submit KYC identity documents (Customer)',
    description:
      'Allows a `BASIC` tier `CUSTOMER` to submit identity document metadata for manual verification (`FR-02`, `US-02`, `ASM-06`, `APR-09`), transitioning KYC status to `PENDING_REVIEW`.',
  })
  @ApiSuccessResponse(KycSubmissionResponseModel, {
    status: 201,
    description: 'KYC submission created in PENDING status',
  })
  @ApiStandardErrorResponses([400, 401, 403, 409])
  submitDocuments(
    @CurrentUser() submitter: AuthenticatedUser,
    @Body() dto: SubmitKycDto,
    @Req() request: RequestWithUser,
  ): Promise<KycSubmissionResponseDto> {
    return this.kycService.submitDocuments(submitter, dto, request.ip ?? null);
  }

  @Roles(UserRole.CUSTOMER)
  @Get('me')
  @ApiOperation({
    summary: 'List own KYC submissions (Customer)',
    description:
      'Returns paginated KYC submission history for the authenticated `CUSTOMER` (`FR-02`, `US-02`).',
  })
  @ApiPaginatedResponse(KycSubmissionResponseModel, {
    description: 'Paginated list of customer KYC submissions returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listMySubmissions(
    @CurrentUser() requester: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedResult<KycSubmissionResponseDto>> {
    return this.kycService.listMySubmissions(requester, query);
  }

  @Roles(UserRole.ADMIN)
  @Get()
  @ApiOperation({
    summary: 'List all KYC submissions (Admin)',
    description:
      'Returns paginated KYC submissions across customers with optional status and user filters (`FR-02`, `US-03`, `APR-09`). Restricted to `ADMIN`.',
  })
  @ApiPaginatedResponse(KycSubmissionResponseModel, {
    description: 'Paginated list of KYC submissions returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listSubmissions(
    @Query() query: ListKycSubmissionsQueryDto,
  ): Promise<PaginatedResult<KycSubmissionResponseDto>> {
    return this.kycService.listSubmissions(query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.ADMIN)
  @Get(':id')
  @ApiOperation({
    summary: 'Get KYC submission by ID',
    description:
      'Returns a single KYC submission record (`FR-02`, `APR-09`). Accessible to the owning `CUSTOMER` or `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'KYC submission ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '10',
  })
  @ApiSuccessResponse(KycSubmissionResponseModel, {
    status: 200,
    description: 'KYC submission returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  getSubmissionById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<KycSubmissionResponseDto> {
    return this.kycService.getSubmissionByIdForRequester(id, requester);
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id/review')
  @ApiOperation({
    summary: 'Approve or reject a pending KYC submission (Admin)',
    description:
      'Reviews a `PENDING` KYC submission (`FR-02`, `US-03`, `APR-09`, `DEC-11`). Approving upgrades the customer to `VERIFIED` tier (`30,000.00 EGP/day`) and writes an immutable audit record. Self-review is forbidden.',
  })
  @ApiParam({
    name: 'id',
    description: 'KYC submission ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '10',
  })
  @ApiSuccessResponse(KycSubmissionResponseModel, {
    status: 200,
    description: 'KYC submission reviewed and updated',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  reviewSubmission(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() reviewer: AuthenticatedUser,
    @Body() dto: ReviewKycSubmissionDto,
    @Req() request: RequestWithUser,
  ): Promise<KycSubmissionResponseDto> {
    return this.kycService.reviewSubmission(
      id,
      reviewer,
      dto,
      request.ip ?? null,
    );
  }
}
