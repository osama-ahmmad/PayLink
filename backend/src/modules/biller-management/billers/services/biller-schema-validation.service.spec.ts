import { HttpStatus } from '@nestjs/common';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import { BillerSchemaValidationService } from './biller-schema-validation.service.js';

describe('BillerSchemaValidationService', () => {
  const service = new BillerSchemaValidationService();

  describe('validateAndNormalizeSchemaDefinitions', () => {
    it('normalizes valid schema definitions and preserves null/empty regex as null', () => {
      const normalized = service.validateAndNormalizeSchemaDefinitions([
        {
          fieldName: ' meter_number ',
          fieldLabel: ' Electricity Meter Number ',
          fieldType: ' string ',
          isRequired: true,
          validationRegex: ' ^[0-9]{8,12}$ ',
        },
        {
          fieldName: 'branch_code',
          fieldLabel: 'Branch Code',
          fieldType: 'string',
          isRequired: false,
          validationRegex: '   ',
        },
      ]);

      expect(normalized).toEqual([
        {
          fieldName: 'meter_number',
          fieldLabel: 'Electricity Meter Number',
          fieldType: 'string',
          isRequired: true,
          validationRegex: '^[0-9]{8,12}$',
        },
        {
          fieldName: 'branch_code',
          fieldLabel: 'Branch Code',
          fieldType: 'string',
          isRequired: false,
          validationRegex: null,
        },
      ]);
    });

    it('rejects empty definitions, duplicate fieldNames, blank fields, and invalid regex', () => {
      expect(() => service.validateAndNormalizeSchemaDefinitions([])).toThrow(
        DomainException,
      );

      expect(() =>
        service.validateAndNormalizeSchemaDefinitions([
          {
            fieldName: 'meter_number',
            fieldLabel: 'Meter 1',
            fieldType: 'string',
            isRequired: true,
          },
          {
            fieldName: ' meter_number ',
            fieldLabel: 'Meter 2',
            fieldType: 'string',
            isRequired: true,
          },
        ]),
      ).toThrow(/Duplicate service schema fieldName/);

      expect(() =>
        service.validateAndNormalizeSchemaDefinitions([
          {
            fieldName: 'meter_number',
            fieldLabel: 'Meter',
            fieldType: 'string',
            isRequired: true,
            validationRegex: '[unclosed',
          },
        ]),
      ).toThrow(/Invalid validationRegex/);
    });
  });

  describe('validateInquiryParameters', () => {
    const schemas = [
      {
        fieldName: 'meter_number',
        fieldLabel: 'Meter Number',
        fieldType: 'string',
        isRequired: true,
        validationRegex: '^[0-9]{8,12}$',
      },
      {
        fieldName: 'region',
        fieldLabel: 'Region',
        fieldType: 'string',
        isRequired: false,
        validationRegex: '^[A-Z]{2,6}$',
      },
    ];

    it('accepts valid required and optional fields', () => {
      expect(
        service.validateInquiryParameters(schemas, {
          meter_number: ' 1234567890 ',
          region: 'CAIRO',
        }),
      ).toEqual({
        meter_number: '1234567890',
        region: 'CAIRO',
      });

      expect(
        service.validateInquiryParameters(schemas, {
          meter_number: '12345678',
        }),
      ).toEqual({
        meter_number: '12345678',
      });
    });

    it('rejects missing required fields, regex mismatches, non-primitives, and undeclared fields', () => {
      try {
        service.validateInquiryParameters(schemas, {});
        expect.unreachable('Expected missing required field to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(DomainException);
        expect((error as DomainException).code).toBe(
          DomainErrorCode.VALIDATION_ERROR,
        );
        expect((error as DomainException).getStatus()).toBe(
          HttpStatus.BAD_REQUEST,
        );
      }

      expect(() =>
        service.validateInquiryParameters(schemas, {
          meter_number: 'ABC',
        }),
      ).toThrow(/does not match the required format/);

      expect(() =>
        service.validateInquiryParameters(schemas, {
          meter_number: '12345678',
          unexpected_field: 'x',
        }),
      ).toThrow(/Unsupported biller input field/);

      expect(() =>
        service.validateInquiryParameters(schemas, {
          meter_number: { nested: true },
        }),
      ).toThrow(/must be a primitive value/);
    });
  });

  describe('sanitizeEndpointConfig', () => {
    it('redacts secret-like keys recursively while preserving safe operational config', () => {
      const sanitized = service.sanitizeEndpointConfig({
        mode: 'HTTP',
        baseUrl: 'http://electroco.internal:4001',
        timeoutMs: 10000,
        apiKey: 'super-secret-key',
        auth: {
          clientSecret: 'nested-secret',
          bearerToken: 'tok_123',
          username: 'service-account',
        },
      });

      expect(sanitized).toEqual({
        mode: 'HTTP',
        baseUrl: 'http://electroco.internal:4001',
        timeoutMs: 10000,
        apiKey: '[REDACTED]',
        auth: {
          clientSecret: '[REDACTED]',
          bearerToken: '[REDACTED]',
          username: 'service-account',
        },
      });
    });
  });
});
