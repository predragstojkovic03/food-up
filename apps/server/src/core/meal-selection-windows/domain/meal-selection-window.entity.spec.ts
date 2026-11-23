import { InvalidOperationException } from 'src/shared/domain/exceptions/invalid-operation.exception';
import { MealSelectionWindow } from './meal-selection-window.entity';

const HOUR = 3_600_000;

function build(
  opts: {
    startOffset?: number;
    endOffset?: number;
    isLocked?: boolean;
    targetDates?: string[];
    menuPeriodIds?: string[];
  } = {},
): MealSelectionWindow {
  const now = Date.now();
  return MealSelectionWindow.reconstitute(
    'w1',
    new Date(now + (opts.startOffset ?? -HOUR)),
    new Date(now + (opts.endOffset ?? 2 * HOUR)),
    new Set(opts.targetDates ?? ['2027-03-01', '2027-03-02']),
    'b1',
    opts.menuPeriodIds ?? ['p1', 'p2'],
    opts.isLocked ?? false,
  );
}

describe('MealSelectionWindow edit locks', () => {
  it('rejects changing endTime once the window has started', () => {
    const w = build();
    expect(() => w.update(undefined, new Date(Date.now() + 5 * HOUR))).toThrow(
      InvalidOperationException,
    );
  });

  it('rejects changing startTime once the window has started', () => {
    const w = build();
    expect(() => w.update(new Date(Date.now() + HOUR))).toThrow(
      InvalidOperationException,
    );
  });

  it('allows changing startTime before the window starts', () => {
    const w = build({ startOffset: HOUR, endOffset: 3 * HOUR });
    const start = new Date(Date.now() + 2 * HOUR);
    w.update(start);
    expect(w.startTime).toBe(start);
  });

  it('rejects changing endTime after the deadline has passed', () => {
    const w = build({ startOffset: -3 * HOUR, endOffset: -HOUR });
    expect(() =>
      w.update(new Date(Date.now() - 4 * HOUR), new Date(Date.now() + HOUR)),
    ).toThrow(InvalidOperationException);
  });

  it('allows changing endTime before the window starts', () => {
    const w = build({ startOffset: HOUR, endOffset: 3 * HOUR });
    const end = new Date(Date.now() + 5 * HOUR);
    w.update(undefined, end);
    expect(w.endTime).toBe(end);
  });

  it('rejects changing targetDates while open', () => {
    const w = build();
    expect(() =>
      w.update(
        undefined,
        undefined,
        undefined,
        undefined,
        new Set(['2027-03-01', '2027-03-03']),
      ),
    ).toThrow(InvalidOperationException);
  });

  it('rejects changing menuPeriodIds while open', () => {
    const w = build();
    expect(() => w.update(undefined, undefined, undefined, ['p1'])).toThrow(
      InvalidOperationException,
    );
  });

  it('allows changing targetDates and menuPeriodIds before the window starts', () => {
    const w = build({ startOffset: HOUR, endOffset: 3 * HOUR });
    w.update(undefined, undefined, undefined, ['p3'], new Set(['2027-04-01']));
    expect(w.menuPeriodIds).toEqual(['p3']);
    expect([...w.targetDates]).toEqual(['2027-04-01']);
  });

  it('allows resending unchanged values while open', () => {
    const w = build();
    const sameEnd = new Date(w.endTime.getTime());
    const sameStart = new Date(w.startTime.getTime());
    expect(() =>
      w.update(
        sameStart,
        sameEnd,
        undefined,
        ['p2', 'p1'],
        new Set(['2027-03-02', '2027-03-01']),
      ),
    ).not.toThrow();
  });

  it('allows toggling isLocked while open', () => {
    const w = build();
    w.update(undefined, undefined, undefined, undefined, undefined, true);
    expect(w.isLocked).toBe(true);
  });
});
