import {
  IMyMealSelectionResponse,
  IReplaceMySelectionsDay,
  MealType,
} from '@food-up/shared';
import { bearer } from '../support/auth';
import { createTestApp, TestApp } from '../support/test-app';
import {
  TestBusiness,
  TestEmployee,
  TestMenuItem,
  TestSupplier,
} from '../support/test-data';

/**
 * The meal-selection wizard confirms a whole window in one idempotent request:
 * PUT /meal-selections/my/window/:windowId replaces the employee's selections for that window.
 */
describe('Confirm meal selections for a window (e2e)', () => {
  const D1 = '2027-03-01';
  const D2 = '2027-03-02';

  let t: TestApp;
  let business: TestBusiness;
  let ana: TestEmployee;
  let bob: TestEmployee;
  let supplier: TestSupplier;
  let period: { id: string };
  let lunchA1: TestMenuItem;
  let lunchB1: TestMenuItem;
  let soup1: TestMenuItem;
  let lunchA2: TestMenuItem;
  let foreign1: TestMenuItem;
  let window: { id: string };
  let windowB: { id: string };

  beforeAll(async () => {
    t = await createTestApp();
    await t.reset();
    const d = t.data;
    business = await d.business({ name: 'Acme' });
    ana = await d.employee(business, { name: 'Ana' });
    bob = await d.employee(business, { name: 'Bob' });
    supplier = await d.managedSupplier(business, { name: 'Kitchen' });
    period = await d.menuPeriod(supplier, D1, D2);
    const lunchMealA = await d.meal(supplier, {
      name: 'Sarma',
      type: MealType.Lunch,
      price: 500,
    });
    const lunchMealB = await d.meal(supplier, {
      name: 'Cevapi',
      type: MealType.Lunch,
      price: 600,
    });
    const soupMeal = await d.meal(supplier, {
      name: 'Soup',
      type: MealType.Soup,
      price: 200,
    });
    lunchA1 = await d.menuItem(period, lunchMealA, D1);
    lunchB1 = await d.menuItem(period, lunchMealB, D1);
    soup1 = await d.menuItem(period, soupMeal, D1);
    lunchA2 = await d.menuItem(period, lunchMealA, D2);

    const otherPeriod = await d.menuPeriod(supplier, D1, D1);
    foreign1 = await d.menuItem(otherPeriod, lunchMealA, D1);

    window = await openWindow(business, [period]);

    const businessB = await d.business({ name: 'Other Co' });
    const supplierB = await d.managedSupplier(businessB, { name: 'Other' });
    const periodB = await d.menuPeriod(supplierB, D1, D2);
    windowB = await openWindow(businessB, [periodB]);
  });

  afterAll(() => t.close());

  beforeEach(async () => {
    await t.dataSource.query('DELETE FROM meal_selection');
  });

  function openWindow(
    forBusiness: TestBusiness,
    periods: { id: string }[],
    opts: { endTime?: Date; isLocked?: boolean } = {},
  ) {
    return t.data.window(forBusiness, {
      menuPeriods: periods,
      targetDates: [D1, D2],
      startTime: new Date(Date.now() - 60_000),
      endTime: opts.endTime ?? new Date(Date.now() + 3_600_000),
      isLocked: opts.isLocked,
    });
  }

  const put = (
    who: TestEmployee,
    windowId: string,
    days: IReplaceMySelectionsDay[] | unknown,
  ) =>
    t
      .http()
      .put(`/api/meal-selections/my/window/${windowId}`)
      .set('Authorization', bearer(who))
      .send(days === undefined ? {} : { days });

  const mine = async (
    who: TestEmployee,
    windowId = window.id,
  ): Promise<{ status: number; body: IMyMealSelectionResponse[] }> => {
    const res = await t
      .http()
      .get(`/api/meal-selections/my/window/${windowId}`)
      .set('Authorization', bearer(who));
    const body: IMyMealSelectionResponse[] = Array.isArray(res.body)
      ? [...res.body].sort(
          (a, b) =>
            a.date.localeCompare(b.date) ||
            (a.meal?.type ?? '').localeCompare(b.meal?.type ?? ''),
        )
      : res.body;
    return { status: res.status, body };
  };

  const day = (
    date: string,
    menuItems: TestMenuItem[],
    skipped = false,
  ): IReplaceMySelectionsDay => ({
    date,
    skipped,
    menuItemIds: menuItems.map((m) => m.id),
  });

  const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
  const summary = (rows: IMyMealSelectionResponse[]) =>
    rows.map((r) => `${r.date}:${r.menuItemId}`);

  it('saves meals on several days and a skipped day', async () => {
    const res = await put(ana, window.id, [
      day(D1, [lunchA1, soup1]),
      day(D2, [], true),
    ]);
    expect(res.status).toBe(200);

    const saved = await mine(ana);
    expect(saved.body).toHaveLength(3);
    const [lunch, soup, skip] = saved.body;
    expect(lunch).toMatchObject({
      date: D1,
      menuItemId: lunchA1.id,
      quantity: 1,
    });
    expect(soup).toMatchObject({
      date: D1,
      menuItemId: soup1.id,
      quantity: 1,
    });
    expect(skip).toMatchObject({ date: D2, menuItemId: null, meal: null });
    expect(ids(res.body)).toEqual(ids(saved.body));
  });

  it('is idempotent: the same body twice leaves the same rows with the same ids', async () => {
    const days = [day(D1, [lunchA1, soup1]), day(D2, [], true)];
    expect((await put(ana, window.id, days)).status).toBe(200);
    const first = await mine(ana);
    expect((await put(ana, window.id, days)).status).toBe(200);
    const second = await mine(ana);

    expect(first.body).toHaveLength(3);
    expect(second.body).toHaveLength(3);
    expect(ids(second.body)).toEqual(ids(first.body));
  });

  it('concurrent identical confirms leave exactly one set of rows', async () => {
    const days = [day(D1, [lunchA1, soup1])];
    const [first, second] = await Promise.all([
      put(ana, window.id, days),
      put(ana, window.id, days),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    const saved = await mine(ana);
    expect(saved.body.filter((r) => r.date === D1)).toHaveLength(2);
    expect(saved.body).toHaveLength(2);
  });

  it('changing a meal keeps the row id and updates the meal and price', async () => {
    expect((await put(ana, window.id, [day(D1, [lunchA1])])).status).toBe(200);
    const before = (await mine(ana)).body;
    expect(before).toHaveLength(1);

    expect((await put(ana, window.id, [day(D1, [lunchB1])])).status).toBe(200);
    const after = (await mine(ana)).body;
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
    expect(after[0].menuItemId).toBe(lunchB1.id);

    const rows = await t.dataSource.query(
      'SELECT price FROM meal_selection WHERE id = $1',
      [after[0].id],
    );
    expect(Number(rows[0].price)).toBe(lunchB1.price);
  });

  it('unticking a saved meal deletes it', async () => {
    await put(ana, window.id, [day(D1, [lunchA1, soup1])]);
    expect((await put(ana, window.id, [day(D1, [lunchA1])])).status).toBe(200);

    const after = (await mine(ana)).body;
    expect(summary(after)).toEqual([`${D1}:${lunchA1.id}`]);
  });

  it('skipping a day that had two meals leaves exactly one skip row', async () => {
    await put(ana, window.id, [day(D1, [lunchA1, soup1])]);
    expect((await put(ana, window.id, [day(D1, [], true)])).status).toBe(200);

    const after = (await mine(ana)).body;
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ date: D1, menuItemId: null });
  });

  it('un-skipping a day removes the skip row and saves the meals', async () => {
    await put(ana, window.id, [day(D1, [], true)]);
    expect(
      (await put(ana, window.id, [day(D1, [lunchA1, soup1])])).status,
    ).toBe(200);

    const after = (await mine(ana)).body;
    expect(summary(after)).toEqual([
      `${D1}:${lunchA1.id}`,
      `${D1}:${soup1.id}`,
    ]);
  });

  it('leaving a date out removes its rows', async () => {
    await put(ana, window.id, [day(D1, [lunchA1]), day(D2, [lunchA2])]);
    expect((await put(ana, window.id, [day(D1, [lunchA1])])).status).toBe(200);

    const after = (await mine(ana)).body;
    expect(summary(after)).toEqual([`${D1}:${lunchA1.id}`]);
  });

  it('collapses leftover duplicates', async () => {
    await t.data.selection(window, ana, D1, lunchA1);
    await t.data.selection(window, ana, D1, lunchA1);

    expect((await put(ana, window.id, [day(D1, [lunchA1])])).status).toBe(200);

    const after = (await mine(ana)).body;
    expect(summary(after)).toEqual([`${D1}:${lunchA1.id}`]);
  });

  it('rejects a menu item from a period outside the window with 409 and saves nothing', async () => {
    await put(ana, window.id, [day(D1, [lunchA1])]);

    const res = await put(ana, window.id, [
      day(D1, [lunchB1]),
      day(D2, [foreign1]),
    ]);
    expect(res.status).toBe(409);

    expect(summary((await mine(ana)).body)).toEqual([`${D1}:${lunchA1.id}`]);
  });

  it('rejects a menu item for a different day with 409', async () => {
    const res = await put(ana, window.id, [day(D1, [lunchA2])]);
    expect(res.status).toBe(409);
    expect((await mine(ana)).body).toHaveLength(0);
  });

  it('rejects an unknown menu item id with 409', async () => {
    const res = await put(ana, window.id, [
      { date: D1, skipped: false, menuItemIds: ['01UNKNOWNMENUITEM0000000'] },
    ]);
    expect(res.status).toBe(409);
    expect((await mine(ana)).body).toHaveLength(0);
  });

  it('rejects a closed window with 400 and saves nothing', async () => {
    const closed = await openWindow(business, [period], {
      endTime: new Date(Date.now() - 60_000),
    });
    await t.data.selection(closed, ana, D1, lunchA1);

    const res = await put(ana, closed.id, [day(D1, [lunchB1])]);
    expect(res.status).toBe(400);

    expect(summary((await mine(ana, closed.id)).body)).toEqual([
      `${D1}:${lunchA1.id}`,
    ]);
  });

  it('rejects a locked window with 400 and saves nothing', async () => {
    const locked = await openWindow(business, [period], { isLocked: true });
    await t.data.selection(locked, ana, D1, lunchA1);

    const res = await put(ana, locked.id, [day(D1, [lunchB1])]);
    expect(res.status).toBe(400);

    expect(summary((await mine(ana, locked.id)).body)).toEqual([
      `${D1}:${lunchA1.id}`,
    ]);
  });

  describe('malformed requests', () => {
    const cases: [string, () => unknown][] = [
      ['a duplicate date', () => [day(D1, [lunchA1]), day(D1, [soup1])]],
      ['skipped with items', () => [day(D1, [lunchA1], true)]],
      ['two lunch items on one day', () => [day(D1, [lunchA1, lunchB1])]],
      ['a date not in the window', () => [day('2027-03-05', [])]],
      ['missing days', () => undefined],
      [
        'menuItemIds that is not an array',
        () => [{ date: D1, skipped: false, menuItemIds: lunchA1.id }],
      ],
    ];

    it.each(cases)(
      'rejects %s with 400 and saves nothing',
      async (_n, body) => {
        await put(ana, window.id, [day(D2, [lunchA2])]);

        const res = await put(ana, window.id, body());
        expect(res.status).toBe(400);

        expect(summary((await mine(ana)).body)).toEqual([
          `${D2}:${lunchA2.id}`,
        ]);
      },
    );
  });

  it("returns 404 for another business's window", async () => {
    // control: the route exists and works for the employee's own window
    expect((await put(ana, window.id, [day(D1, [])])).status).toBe(200);

    const res = await put(ana, windowB.id, [day(D1, [])]);
    expect(res.status).toBe(404);
  });

  it("does not touch another employee's rows", async () => {
    await put(bob, window.id, [day(D1, [lunchA1])]);
    const bobBefore = (await mine(bob)).body;
    expect(bobBefore).toHaveLength(1);

    expect((await put(ana, window.id, [day(D1, [], true)])).status).toBe(200);

    const bobAfter = (await mine(bob)).body;
    expect(bobAfter).toHaveLength(1);
    expect(bobAfter[0].id).toBe(bobBefore[0].id);
    expect(bobAfter[0].menuItemId).toBe(lunchA1.id);
  });

  it('old per-selection endpoints are disabled', async () => {
    const post = await t
      .http()
      .post('/api/meal-selections')
      .set('Authorization', bearer(ana))
      .send({
        mealSelectionWindowId: window.id,
        date: D1,
        menuItemId: lunchA1.id,
      });
    expect(post.status).toBe(404);

    const patch = await t
      .http()
      .patch('/api/meal-selections/01ANYSELECTIONID00000000')
      .set('Authorization', bearer(ana))
      .send({ menuItemId: lunchB1.id });
    expect(patch.status).toBe(404);
  });
});
