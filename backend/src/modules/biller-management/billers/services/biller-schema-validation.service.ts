import { HttpStatus, Injectable } from '@nestjs/common';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import type { BillerServiceSchemaFieldDto } from '../dto/create-biller.dto.js';

export interface ServiceSchemaRule {
  readonly fieldName: string;
  readonly fieldLabel: string;
  readonly fieldType: string;
  readonly isRequired: boolean;
  readonly validationRegex: string | null;
}

export interface NormalizedServiceSchemaField {
  readonly fieldName: string;
  readonly fieldLabel: string;
  readonly fieldType: string;
  readonly isRequired: boolean;
  readonly validationRegex: string | null;
}

const SENSITIVE_KEY_PATTERN =
  /(secret|password|passwd|token|apikey|api_key|authorization|credential|privatekey|private_key)/i;

const MAX_REGEX_LENGTH = 255;

/**
 * Focused validation service for `BillerServiceSchema` definitions and inquiry
 * input payloads (FR-06, FR-07, US-08, US-10, UC-10, class_diagram.md).
 *
 * Does not invent field types or hardcoded validation rules: enforces only the
 * schema fields stored in `biller_service_schemas` (`isRequired`, `validationRegex`,
 * and declared `fieldName` keys).
 */
@Injectable()
export class BillerSchemaValidationService {
  /**
   * Validates and normalizes an array of biller service schema field definitions
   * prior to persistence. Rejects blank values, duplicate `fieldName` entries,
   * and syntactically invalid regular expressions.
   */
  validateAndNormalizeSchemaDefinitions(
    definitions: readonly BillerServiceSchemaFieldDto[],
  ): NormalizedServiceSchemaField[] {
    if (!definitions || definitions.length === 0) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'A biller must define at least one service input schema field',
        HttpStatus.BAD_REQUEST,
      );
    }

    const seenFieldNames = new Set<string>();
    const normalized: NormalizedServiceSchemaField[] = [];

    for (const field of definitions) {
      const fieldName = field.fieldName.trim();
      const fieldLabel = field.fieldLabel.trim();
      const fieldType = field.fieldType.trim();

      if (
        fieldName.length === 0 ||
        fieldLabel.length === 0 ||
        fieldType.length === 0
      ) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'Service schema fieldName, fieldLabel, and fieldType must not be blank',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (seenFieldNames.has(fieldName)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Duplicate service schema fieldName "${fieldName}"`,
          HttpStatus.BAD_REQUEST,
        );
      }
      seenFieldNames.add(fieldName);

      let validationRegex: string | null = null;
      if (
        field.validationRegex !== undefined &&
        field.validationRegex !== null
      ) {
        const trimmedRegex = field.validationRegex.trim();
        if (trimmedRegex.length > 0) {
          if (trimmedRegex.length > MAX_REGEX_LENGTH) {
            throw new DomainException(
              DomainErrorCode.VALIDATION_ERROR,
              `validationRegex for field "${fieldName}" exceeds ${MAX_REGEX_LENGTH} characters`,
              HttpStatus.BAD_REQUEST,
            );
          }
          this.assertValidRegex(trimmedRegex, fieldName);
          validationRegex = trimmedRegex;
        }
      }

      normalized.push({
        fieldName,
        fieldLabel,
        fieldType,
        isRequired: Boolean(field.isRequired),
        validationRegex,
      });
    }

    return normalized;
  }

  /**
   * Validates inquiry input parameters against a biller's persisted
   * `BillerServiceSchema` rules (FR-07, FR-08, class_diagram.md RequestValidator).
   *
   * Returns a clean normalized map of validated parameter values.
   */
  validateInquiryParameters(
    schemas: readonly ServiceSchemaRule[],
    parameters?: Record<string, unknown>,
  ): Record<string, string | number | boolean> {
    const provided = parameters ?? {};
    const schemaByName = new Map<string, ServiceSchemaRule>();
    for (const schema of schemas) {
      schemaByName.set(schema.fieldName, schema);
    }

    if (schemas.length > 0) {
      const unknownFields = Object.keys(provided).filter(
        (key) => !schemaByName.has(key),
      );
      if (unknownFields.length > 0) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Unsupported biller input field(s): ${unknownFields.join(', ')}`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const validated: Record<string, string | number | boolean> = {};

    for (const schema of schemas) {
      const rawValue = provided[schema.fieldName];
      const isMissing =
        rawValue === undefined ||
        rawValue === null ||
        (typeof rawValue === 'string' && rawValue.trim().length === 0);

      if (isMissing) {
        if (schema.isRequired) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            `Missing required biller input field "${schema.fieldName}" (${schema.fieldLabel})`,
            HttpStatus.BAD_REQUEST,
          );
        }
        continue;
      }

      if (
        typeof rawValue !== 'string' &&
        typeof rawValue !== 'number' &&
        typeof rawValue !== 'boolean'
      ) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Biller input field "${schema.fieldName}" must be a primitive value`,
          HttpStatus.BAD_REQUEST,
        );
      }

      if (typeof rawValue === 'number' && !Number.isFinite(rawValue)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Biller input field "${schema.fieldName}" must be a finite value`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const normalizedValue =
        typeof rawValue === 'string' ? rawValue.trim() : rawValue;
      const stringRepresentation = String(normalizedValue);

      if (schema.validationRegex) {
        const regex = this.compileRegex(
          schema.validationRegex,
          schema.fieldName,
        );
        if (!regex.test(stringRepresentation)) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            `Biller input field "${schema.fieldName}" (${schema.fieldLabel}) does not match the required format`,
            HttpStatus.BAD_REQUEST,
          );
        }
      }

      validated[schema.fieldName] = normalizedValue;
    }

    return validated;
  }

  /**
   * Produces a deep-copied, secret-redacted copy of `endpointConfig` safe for
   * administrative API responses and audit logs (NFR-SEC-01).
   */
  sanitizeEndpointConfig(
    endpointConfig: Record<string, unknown>,
  ): Record<string, unknown> {
    const sanitizeRecord = (
      input: Record<string, unknown>,
    ): Record<string, unknown> => {
      const sanitized: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(input)) {
        if (SENSITIVE_KEY_PATTERN.test(key)) {
          sanitized[key] = '[REDACTED]';
        } else if (
          typeof value === 'object' &&
          value !== null &&
          !Array.isArray(value)
        ) {
          sanitized[key] = sanitizeRecord(value as Record<string, unknown>);
        } else {
          sanitized[key] = value;
        }
      }
      return sanitized;
    };

    return sanitizeRecord(endpointConfig);
  }

  private assertValidRegex(pattern: string, fieldName: string): void {
    this.compileRegex(pattern, fieldName);
  }

  private compileRegex(pattern: string, fieldName: string): RegExp {
    try {
      return new RegExp(pattern);
    } catch {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Invalid validationRegex for service schema field "${fieldName}"`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}
