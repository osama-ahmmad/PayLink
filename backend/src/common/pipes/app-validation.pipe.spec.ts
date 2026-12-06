import { BadRequestException } from '@nestjs/common';
import { BillerProtocol } from '../enums/domain.enums.js';
import { CreateBillerDto } from '../../modules/biller-management/billers/dto/create-biller.dto.js';
import { InitiatePaymentDto } from '../../modules/payment-processing/payments/dto/payment.dto.js';
import { PaginationQueryDto } from '../dto/pagination-query.dto.js';
import { createAppValidationPipe } from './app-validation.pipe.js';

describe('createAppValidationPipe & DTO validation', () => {
  const pipe = createAppValidationPipe();

  it('accepts valid InitiatePaymentDto with exact decimal string and BigInt ID string', async () => {
    const result = await pipe.transform(
      {
        billerId: '12',
        billReference: 'MTR-998877',
        billAmount: '350.00',
      },
      { type: 'body', metatype: InitiatePaymentDto },
    );

    expect(result).toBeInstanceOf(InitiatePaymentDto);
    expect(result.billAmount).toBe('350.00');
  });

  it('rejects unknown properties and invalid decimal precision on InitiatePaymentDto', async () => {
    await expect(
      pipe.transform(
        {
          billerId: '12',
          billReference: 'MTR-998877',
          billAmount: '350.999',
          injectedUserId: '1',
        },
        { type: 'body', metatype: InitiatePaymentDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('validates nested serviceSchemas arrays on CreateBillerDto', async () => {
    const valid = await pipe.transform(
      {
        code: 'ELECTROCO',
        name: 'ElectroCo Electricity',
        category: 'electricity',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: { baseUrl: 'http://mock-electroco:4001' },
        serviceSchemas: [
          {
            fieldName: 'meter_number',
            fieldLabel: 'Meter Number',
            fieldType: 'string',
            isRequired: true,
          },
        ],
      },
      { type: 'body', metatype: CreateBillerDto },
    );

    expect(valid).toBeInstanceOf(CreateBillerDto);
    expect(valid.serviceSchemas).toHaveLength(1);

    await expect(
      pipe.transform(
        {
          code: 'ELECTROCO',
          name: 'ElectroCo Electricity',
          category: 'electricity',
          protocol: BillerProtocol.REST_SYNC,
          endpointConfig: {},
          serviceSchemas: [],
        },
        { type: 'body', metatype: CreateBillerDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('transforms pagination query strings into bounded numbers', async () => {
    const result = await pipe.transform(
      { page: '2', limit: '25' },
      { type: 'query', metatype: PaginationQueryDto },
    );

    expect(result).toBeInstanceOf(PaginationQueryDto);
    expect(result.page).toBe(2);
    expect(result.limit).toBe(25);
  });
});
