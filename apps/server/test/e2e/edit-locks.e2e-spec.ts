import { MealType } from '@food-up/shared';
import { bearer } from '../support/auth';
import { TestBusiness, TestEmployee, TestSupplier } from '../support/test-data';
import { createTestApp, TestApp } from '../support/test-app';

describe('Edit locks (e2e)', () => {
  const DAY = '2027-03-01';
  const NEXT_DAY = '2027-03-02';
  const HOUR = 3_600_000;

  let t: TestApp;
  let business: TestBusiness;
  let manager: TestEmployee;
  let supplier: TestSupplier;
  let period: { id: string };
  let otherPeriod: { id: string };

  beforeAll(async () => {
    t = await createTestApp();
    await t.reset();
    const d = t.data;
    business = await d.business({ name: 'Acme' });
    manager = await d.manager(business, {
      name: 'Mira Manager',
      email: 'mira@acme.test',
    });
    supplier = await d.managedSupplier(business, {
      name: 'Kitchen',
      email: 'orders@kitchen.test',
    });
    const meal = await d.meal(supplier, {
      name: 'Sarma',
      type: MealType.Lunch,
      price: 500,
    });
    period = await d.menuPeriod(supplier, DAY, NEXT_DAY);
    otherPeriod = await d.menuPeriod(supplier, DAY, NEXT_DAY);
    for (const p of [period, otherPeriod]) {
      await d.menuItem(p, meal, DAY);
      await d.menuItem(p, meal, NEXT_DAY);
    }
  });

  afterAll(() => t.close());

  const patch = (path: string, body: object) =>
    t
      .http()
      .patch(`/api${path}`)
      .set('Authorization', bearer(manager))
      .send(body);

  describe('window', () => {
    const openWindow = () =>
      t.data.window(business, {
        menuPeriods: [period],
        targetDates: [DAY],
        startTime: new Date(Date.now() - HOUR),
        endTime: new Date(Date.now() + 2 * HOUR),
      });

    const readRow = async (id: string) => {
      const [row] = await t.dataSource.query(
        `SELECT end_time, target_dates::text AS target_dates, is_locked FROM meal_selection_window WHERE id = $1`,
        [id],
      );
      const periods = await t.dataSource.query(
        `SELECT menu_period_id FROM meal_selection_window_menu_periods_menu_period WHERE meal_selection_window_id = $1 ORDER BY menu_period_id`,
        [id],
      );
      return {
        ...row,
        periods: periods.map(
          (p: { menu_period_id: string }) => p.menu_period_id,
        ),
      };
    };

    it('rejects changing the start time of an open window', async () => {
      const w = await openWindow();
      const before = await readRow(w.id);
      const res = await patch(`/meal-selection-windows/${w.id}`, {
        startTime: new Date(Date.now() + HOUR).toISOString(),
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/start time/);
      expect(await readRow(w.id)).toEqual(before);
    });

    it('rejects changing the deadline of an open window', async () => {
      const w = await openWindow();
      const before = await readRow(w.id);
      const res = await patch(`/meal-selection-windows/${w.id}`, {
        endTime: new Date(Date.now() + 5 * HOUR).toISOString(),
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Cannot change/);
      expect(await readRow(w.id)).toEqual(before);
    });

    it('rejects changing the target dates of an open window', async () => {
      const w = await openWindow();
      const before = await readRow(w.id);
      const res = await patch(`/meal-selection-windows/${w.id}`, {
        targetDates: [NEXT_DAY],
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Cannot change/);
      expect(await readRow(w.id)).toEqual(before);
    });

    it('rejects changing the menu periods of an open window', async () => {
      const w = await openWindow();
      const before = await readRow(w.id);
      const res = await patch(`/meal-selection-windows/${w.id}`, {
        menuPeriodIds: [otherPeriod.id],
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Cannot change/);
      expect(await readRow(w.id)).toEqual(before);
    });

    it('still lets the manager lock an open window', async () => {
      const w = await openWindow();
      const res = await patch(`/meal-selection-windows/${w.id}`, {
        isLocked: true,
      });
      expect(res.status).toBe(200);
      expect((await readRow(w.id)).is_locked).toBe(true);
    });

    it('lets the manager change the target dates before the window starts', async () => {
      const w = await t.data.window(business, {
        menuPeriods: [period],
        targetDates: [DAY],
        startTime: new Date(Date.now() + HOUR),
        endTime: new Date(Date.now() + 5 * HOUR),
      });
      const res = await patch(`/meal-selection-windows/${w.id}`, {
        targetDates: [NEXT_DAY],
      });
      expect(res.status).toBe(200);
    });
  });
});
