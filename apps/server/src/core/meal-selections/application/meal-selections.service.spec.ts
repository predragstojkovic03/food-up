import { MealType } from '@food-up/shared';
import { SelectionWindowClosedException } from 'src/core/meal-selection-windows/domain/exceptions/selection-window-closed.exception';
import { EntityInstanceNotFoundException } from 'src/shared/domain/exceptions/entity-instance-not-found.exception';
import { InvalidInputDataException } from 'src/shared/domain/exceptions/invalid-input-data.exception';
import { MenuOutdatedException } from '../domain/exceptions/menu-outdated.exception';
import { MealSelection } from '../domain/meal-selection.entity';
import { MealSelectionsService } from './meal-selections.service';

describe('MealSelectionsService', () => {
  let service: MealSelectionsService;
  let mockRepository: any;
  let mockWindowsService: any;
  let mockEmployeesService: any;
  let mockMenuItemsService: any;
  let mockTransactionRunner: any;
  let window: any;

  const employeeId = 'emp-1';
  const windowId = 'win-1';
  const menuItemId = 'mi-1';
  const identityId = 'identity-1';

  beforeEach(() => {
    mockRepository = {
      insert: jest.fn(),
      findOneByCriteriaOrThrow: jest.fn(),
      update: jest.fn(),
      findAllByEmployeeAndWindow: jest.fn().mockResolvedValue([]),
      findRichByEmployeeAndWindow: jest.fn().mockResolvedValue([]),
      insertMany: jest.fn(),
      delete: jest.fn(),
      lockForEmployeeAndWindow: jest.fn().mockResolvedValue(undefined),
    };
    mockEmployeesService = {
      findByIdentity: jest.fn().mockResolvedValue({ id: employeeId }),
    };
    window = {
      id: windowId,
      isActive: true,
      targetDates: new Set(['2026-01-01']),
      menuPeriodIds: ['period-1'],
    };
    mockWindowsService = {
      findOne: jest.fn().mockResolvedValue(window),
      findOneInMyBusiness: jest.fn().mockResolvedValue(window),
    };
    mockMenuItemsService = {
      findOne: jest.fn().mockResolvedValue({
        id: menuItemId,
        menuPeriodId: 'period-1',
        price: 12.5,
      }),
      findWithMealsByMenuPeriods: jest.fn().mockResolvedValue([]),
    };
    mockTransactionRunner = { run: jest.fn((work) => work()) };

    service = new MealSelectionsService(
      mockRepository,
      mockWindowsService,
      mockEmployeesService,
      mockMenuItemsService,
      { log: jest.fn() } as any,
      mockTransactionRunner,
    );
  });

  describe('create()', () => {
    it("rejects a window outside the employee's business without inserting", async () => {
      mockWindowsService.findOneInMyBusiness.mockRejectedValue(
        new EntityInstanceNotFoundException(),
      );

      await expect(
        service.create(identityId, {
          mealSelectionWindowId: 'win-other',
          date: '2026-01-01',
          menuItemId,
        }),
      ).rejects.toBeInstanceOf(EntityInstanceNotFoundException);
      expect(mockWindowsService.findOneInMyBusiness).toHaveBeenCalledWith(
        'win-other',
        identityId,
      );
      expect(mockRepository.insert).not.toHaveBeenCalled();
    });

    it('captures price from menu item onto selection', async () => {
      const result = await service.create(identityId, {
        mealSelectionWindowId: windowId,
        date: '2026-01-01',
        menuItemId,
      });

      expect(result.price).toBe(12.5);
      expect(mockRepository.insert).toHaveBeenCalledTimes(1);
    });

    it('stores null price when no menu item', async () => {
      const result = await service.create(identityId, {
        mealSelectionWindowId: windowId,
        date: '2026-01-01',
      });

      expect(result.price).toBeNull();
      expect(mockRepository.insert).toHaveBeenCalledTimes(1);
    });

    it('stores null price when menu item has no price', async () => {
      mockMenuItemsService.findOne.mockResolvedValue({
        id: menuItemId,
        menuPeriodId: 'period-1',
        price: null,
      });

      const result = await service.create(identityId, {
        mealSelectionWindowId: windowId,
        date: '2026-01-01',
        menuItemId,
      });

      expect(result.price).toBeNull();
      expect(mockRepository.insert).toHaveBeenCalledTimes(1);
    });
  });

  describe('update()', () => {
    it('updates price when new menu item provided', async () => {
      const mockSelection = {
        id: 'sel-1',
        employeeId,
        mealSelectionWindowId: windowId,
        price: 9.99,
        update: jest.fn(),
      };
      mockRepository.findOneByCriteriaOrThrow.mockResolvedValue(mockSelection);
      mockMenuItemsService.findOne.mockResolvedValue({
        id: 'mi-2',
        menuPeriodId: 'period-1',
        price: 12.5,
      });

      await service.update('sel-1', identityId, { menuItemId: 'mi-2' });

      expect(mockSelection.update).toHaveBeenCalledWith(
        'mi-2',
        undefined,
        12.5,
      );
      expect(mockRepository.update).toHaveBeenCalledTimes(1);
    });

    it('clears price when menuItemId set to null', async () => {
      const mockSelection = {
        id: 'sel-1',
        employeeId,
        mealSelectionWindowId: windowId,
        price: 9.99,
        update: jest.fn(),
      };
      mockRepository.findOneByCriteriaOrThrow.mockResolvedValue(mockSelection);

      await service.update('sel-1', identityId, { menuItemId: null });

      expect(mockSelection.update).toHaveBeenCalledWith(null, undefined, null);
      expect(mockRepository.update).toHaveBeenCalledTimes(1);
    });

    it('does not change price when menuItemId not in dto', async () => {
      const mockSelection = {
        id: 'sel-1',
        employeeId,
        mealSelectionWindowId: windowId,
        price: 9.99,
        update: jest.fn(),
      };
      mockRepository.findOneByCriteriaOrThrow.mockResolvedValue(mockSelection);

      await service.update('sel-1', identityId, { quantity: 3 });

      expect(mockSelection.update).toHaveBeenCalledWith(
        undefined,
        3,
        undefined,
      );
      expect(mockRepository.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('replaceMineForWindow()', () => {
    const D1 = '2026-01-01';
    const D2 = '2026-01-02';
    const item = (id: string, day: string, type: MealType, price?: number) => ({
      id,
      day,
      price,
      meal: { type },
    });
    const lunchA = item('lunch-a', D1, MealType.Lunch, 5);
    const lunchB = item('lunch-b', D1, MealType.Lunch, 6);
    const soup = item('soup', D1, MealType.Soup, 2);
    const lunchD2 = item('lunch-d2', D2, MealType.Lunch, 5);
    const saved = (id: string, date: string, menuItemId?: string) =>
      MealSelection.reconstitute(
        id,
        employeeId,
        windowId,
        date,
        menuItemId,
        menuItemId ? 1 : null,
        menuItemId ? 1 : null,
      );

    beforeEach(() => {
      window.targetDates = new Set([D1, D2]);
      mockMenuItemsService.findWithMealsByMenuPeriods.mockResolvedValue([
        lunchA,
        lunchB,
        soup,
        lunchD2,
      ]);
    });

    const expectNothingWritten = () => {
      expect(mockRepository.insertMany).not.toHaveBeenCalled();
      expect(mockRepository.update).not.toHaveBeenCalled();
      expect(mockRepository.delete).not.toHaveBeenCalled();
    };

    it('runs all writes inside one transaction', async () => {
      let inTransaction = false;
      const writesOutside: string[] = [];
      mockTransactionRunner.run.mockImplementation(
        async (work: () => Promise<unknown>) => {
          inTransaction = true;
          try {
            return await work();
          } finally {
            inTransaction = false;
          }
        },
      );
      for (const method of ['insertMany', 'update', 'delete']) {
        mockRepository[method].mockImplementation(() => {
          if (!inTransaction) writesOutside.push(method);
        });
      }
      mockRepository.findAllByEmployeeAndWindow.mockResolvedValue([
        saved('s-update', D1, lunchA.id),
        saved('s-delete', D2, lunchD2.id),
      ]);

      await service.replaceMineForWindow(identityId, windowId, {
        days: [{ date: D1, skipped: false, menuItemIds: [lunchB.id, soup.id] }],
      });

      expect(mockTransactionRunner.run).toHaveBeenCalledTimes(1);
      expect(mockRepository.insertMany).toHaveBeenCalledTimes(1);
      expect(mockRepository.update).toHaveBeenCalledTimes(1);
      expect(mockRepository.delete).toHaveBeenCalledWith('s-delete');
      expect(writesOutside).toEqual([]);
    });

    it("locks the employee's selections for the window before loading the window and reading saved rows", async () => {
      let inTransaction = false;
      let lockedInTransaction = false;
      mockTransactionRunner.run.mockImplementation(
        async (work: () => Promise<unknown>) => {
          inTransaction = true;
          try {
            return await work();
          } finally {
            inTransaction = false;
          }
        },
      );
      mockRepository.lockForEmployeeAndWindow.mockImplementation(async () => {
        lockedInTransaction = inTransaction;
      });

      await service.replaceMineForWindow(identityId, windowId, {
        days: [{ date: D1, skipped: false, menuItemIds: [lunchA.id] }],
      });

      expect(mockRepository.lockForEmployeeAndWindow).toHaveBeenCalledWith(
        employeeId,
        windowId,
      );
      expect(lockedInTransaction).toBe(true);
      const lockOrder =
        mockRepository.lockForEmployeeAndWindow.mock.invocationCallOrder[0];
      expect(lockOrder).toBeLessThan(
        mockWindowsService.findOneInMyBusiness.mock.invocationCallOrder[0],
      );
      expect(lockOrder).toBeLessThan(
        mockRepository.findAllByEmployeeAndWindow.mock.invocationCallOrder[0],
      );
    });

    it('throws SelectionWindowClosedException when the window is not active and writes nothing', async () => {
      window.isActive = false;

      await expect(
        service.replaceMineForWindow(identityId, windowId, {
          days: [{ date: D1, skipped: false, menuItemIds: [lunchA.id] }],
        }),
      ).rejects.toBeInstanceOf(SelectionWindowClosedException);
      expectNothingWritten();
    });

    it("throws MenuOutdatedException for an id not among the window's menu items", async () => {
      await expect(
        service.replaceMineForWindow(identityId, windowId, {
          days: [{ date: D1, skipped: false, menuItemIds: ['unknown'] }],
        }),
      ).rejects.toBeInstanceOf(MenuOutdatedException);
      expect(
        mockMenuItemsService.findWithMealsByMenuPeriods,
      ).toHaveBeenCalledWith(window.menuPeriodIds);
      expectNothingWritten();
    });

    it("throws MenuOutdatedException when the item's day differs from the request date", async () => {
      await expect(
        service.replaceMineForWindow(identityId, windowId, {
          days: [{ date: D2, skipped: false, menuItemIds: [lunchA.id] }],
        }),
      ).rejects.toBeInstanceOf(MenuOutdatedException);
      expectNothingWritten();
    });

    describe('throws InvalidInputDataException', () => {
      it.each([
        [
          'for a duplicate date',
          [
            { date: D1, skipped: false, menuItemIds: [lunchA.id] },
            { date: D1, skipped: false, menuItemIds: [soup.id] },
          ],
        ],
        [
          'for skipped with items',
          [{ date: D1, skipped: true, menuItemIds: [lunchA.id] }],
        ],
        [
          'for two items of one meal type on one day',
          [{ date: D1, skipped: false, menuItemIds: [lunchA.id, lunchB.id] }],
        ],
        [
          'for a date not in targetDates',
          [{ date: '2026-01-05', skipped: false, menuItemIds: [] }],
        ],
      ])('%s, with nothing written', async (_name, days) => {
        mockRepository.findAllByEmployeeAndWindow.mockResolvedValue([
          saved('s1', D1, lunchA.id),
        ]);

        await expect(
          service.replaceMineForWindow(identityId, windowId, { days }),
        ).rejects.toBeInstanceOf(InvalidInputDataException);
        expectNothingWritten();
      });
    });

    it('snapshots the menu item price on insert and update, and quantity 1', async () => {
      mockRepository.findAllByEmployeeAndWindow.mockResolvedValue([
        saved('s1', D1, lunchA.id),
      ]);

      await service.replaceMineForWindow(identityId, windowId, {
        days: [{ date: D1, skipped: false, menuItemIds: [lunchB.id, soup.id] }],
      });

      const [[updatedId, updated]] = mockRepository.update.mock.calls;
      expect(updatedId).toBe('s1');
      expect(updated).toBeInstanceOf(MealSelection);
      expect(updated).toMatchObject({
        id: 's1',
        menuItemId: lunchB.id,
        quantity: 1,
        price: 6,
      });

      const [[inserted]] = mockRepository.insertMany.mock.calls;
      expect(inserted).toHaveLength(1);
      expect(inserted[0]).toBeInstanceOf(MealSelection);
      expect(inserted[0]).toMatchObject({
        employeeId,
        mealSelectionWindowId: windowId,
        date: D1,
        menuItemId: soup.id,
        quantity: 1,
        price: 2,
      });
      expect(mockRepository.delete).not.toHaveBeenCalled();
    });

    it('inserts a skip row with no menu item, quantity and price', async () => {
      await service.replaceMineForWindow(identityId, windowId, {
        days: [{ date: D1, skipped: true, menuItemIds: [] }],
      });

      const [[inserted]] = mockRepository.insertMany.mock.calls;
      expect(inserted).toHaveLength(1);
      expect(inserted[0]).toMatchObject({
        employeeId,
        mealSelectionWindowId: windowId,
        date: D1,
        menuItemId: null,
        quantity: undefined,
        price: null,
      });
    });

    it('returns findRichByEmployeeAndWindow(employee.id, windowId)', async () => {
      const rich = [{ id: 's1' }];
      mockRepository.findRichByEmployeeAndWindow.mockResolvedValue(rich);

      const result = await service.replaceMineForWindow(identityId, windowId, {
        days: [{ date: D1, skipped: false, menuItemIds: [lunchA.id] }],
      });

      expect(result).toBe(rich);
      expect(mockRepository.findRichByEmployeeAndWindow).toHaveBeenCalledWith(
        employeeId,
        windowId,
      );
    });
  });
});
