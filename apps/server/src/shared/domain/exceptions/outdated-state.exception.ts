import { DomainException } from './domain.exception';

export class OutdatedStateException extends DomainException {
  constructor(
    message: string = 'The data this request was based on has changed',
  ) {
    super(message);
  }
}
