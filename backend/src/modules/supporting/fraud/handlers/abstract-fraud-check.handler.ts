import type {
  FraudCheckContext,
  FraudCheckHandler,
} from '../interfaces/fraud-check.interface.js';

/**
 * Base Chain of Responsibility handler implementing short-circuiting sequential
 * delegation: if `check(context)` throws a `DomainException`, downstream checks
 * are never executed.
 */
export abstract class AbstractFraudCheckHandler implements FraudCheckHandler {
  abstract readonly name: string;
  private nextHandler: FraudCheckHandler | null = null;

  setNext(next: FraudCheckHandler): FraudCheckHandler {
    this.nextHandler = next;
    return next;
  }

  async handle(context: FraudCheckContext): Promise<void> {
    await this.check(context);
    if (this.nextHandler !== null) {
      await this.nextHandler.handle(context);
    }
  }

  protected abstract check(context: FraudCheckContext): Promise<void>;
}
