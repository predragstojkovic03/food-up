import { InvalidOperationException } from 'src/shared/domain/exceptions/invalid-operation.exception';

export class SelectionWindowClosedException extends InvalidOperationException {
  constructor(message: string = 'Meal selection window is not open') {
    super(message);
  }
}
