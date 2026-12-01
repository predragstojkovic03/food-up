import { randomUUID } from 'crypto';
import {
  I_MEAL_SELECTIONS_REPOSITORY,
  IMealSelectionsRepository,
} from 'src/core/meal-selections/domain/meal-selections.repository.interface';
import { InternalFailureException } from 'src/shared/domain/exceptions/internal-failure.exception';
import {
  I_TRANSACTION_RUNNER,
  ITransactionRunner,
} from 'src/shared/application/transaction.runner';
import { createTestApp, TestApp } from '../support/test-app';

describe('Meal selection lock (integration)', () => {
  let t: TestApp;
  let repository: IMealSelectionsRepository;
  let runner: ITransactionRunner;

  const employeeId = randomUUID();
  const windowId = randomUUID();
  const otherWindowId = randomUUID();

  beforeAll(async () => {
    t = await createTestApp();
    repository = t.get<IMealSelectionsRepository>(I_MEAL_SELECTIONS_REPOSITORY);
    runner = t.get<ITransactionRunner>(I_TRANSACTION_RUNNER);
  });

  afterAll(() => t.close());

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** Resolves 'acquired' or 'blocked' depending on whether the promise settles within ms. */
  const settlesWithin = (p: Promise<unknown>, ms: number) =>
    Promise.race([
      p.then(() => 'acquired' as const),
      sleep(ms).then(() => 'blocked' as const),
    ]);

  function holdTransaction(lockWindowId: string) {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let markAcquired!: () => void;
    const acquired = new Promise<void>((r) => (markAcquired = r));
    const done = runner.run(async () => {
      await repository.lockForEmployeeAndWindow(employeeId, lockWindowId);
      markAcquired();
      await gate;
    });
    return { acquired, release, done };
  }

  it('throws when called outside a transaction', async () => {
    await expect(
      repository.lockForEmployeeAndWindow(employeeId, windowId),
    ).rejects.toBeInstanceOf(InternalFailureException);
  });

  it('serialises two transactions for the same employee and window', async () => {
    const a = holdTransaction(windowId);
    await a.acquired;

    const b = holdTransaction(windowId);
    expect(await settlesWithin(b.acquired, 200)).toBe('blocked');

    a.release();
    await a.done;
    expect(await settlesWithin(b.acquired, 2000)).toBe('acquired');
    b.release();
    await b.done;
  });

  it('does not block a different window', async () => {
    const a = holdTransaction(windowId);
    await a.acquired;

    const b = holdTransaction(otherWindowId);
    expect(await settlesWithin(b.acquired, 2000)).toBe('acquired');

    b.release();
    a.release();
    await Promise.all([a.done, b.done]);
  });
});
