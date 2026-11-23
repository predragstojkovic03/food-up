import { OutdatedStateException } from 'src/shared/domain/exceptions/outdated-state.exception';

export class MenuOutdatedException extends OutdatedStateException {
  constructor(
    message: string = 'The menu has changed since the selections were made',
  ) {
    super(message);
  }
}
