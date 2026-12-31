export class DomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class DomainValidationError extends DomainError {
  constructor(message: string, code = 'DOMAIN_VALIDATION_ERROR') {
    super(code, message);
  }
}

export class DomainInvariantError extends DomainError {
  constructor(message: string, code = 'DOMAIN_INVARIANT_ERROR') {
    super(code, message);
  }
}
