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
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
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
@Controller('kyc-submissions')
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Roles(UserRole.CUSTOMER)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  submitDocuments(
    @CurrentUser() submitter: AuthenticatedUser,
    @Body() dto: SubmitKycDto,
    @Req() request: RequestWithUser,
  ): Promise<KycSubmissionResponseDto> {
    return this.kycService.submitDocuments(submitter, dto, request.ip ?? null);
  }

  @Roles(UserRole.CUSTOMER)
  @Get('me')
  listMySubmissions(
    @CurrentUser() requester: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedResult<KycSubmissionResponseDto>> {
    return this.kycService.listMySubmissions(requester, query);
  }

  @Roles(UserRole.ADMIN)
  @Get()
  listSubmissions(
    @Query() query: ListKycSubmissionsQueryDto,
  ): Promise<PaginatedResult<KycSubmissionResponseDto>> {
    return this.kycService.listSubmissions(query);
  }

  @Roles(UserRole.CUSTOMER, UserRole.ADMIN)
  @Get(':id')
  getSubmissionById(
    @Param('id', ParseBigIntPipe) id: bigint,
    @CurrentUser() requester: AuthenticatedUser,
  ): Promise<KycSubmissionResponseDto> {
    return this.kycService.getSubmissionByIdForRequester(id, requester);
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id/review')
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
