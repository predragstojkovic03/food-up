import { MealType } from '@food-up/shared';
import { Inject, Injectable } from '@nestjs/common';
import { EmployeesService } from 'src/core/employees/application/employees.service';
import { MealSelectionWindowsService } from 'src/core/meal-selection-windows/application/meal-selection-windows.service';
import { SelectionWindowClosedException } from 'src/core/meal-selection-windows/domain/exceptions/selection-window-closed.exception';
import { MenuItemsService } from 'src/core/menu-items/application/menu-items.service';
import { I_LOGGER, ILogger } from 'src/shared/application/logger.interface';
import {
  I_TRANSACTION_RUNNER,
  ITransactionRunner,
} from 'src/shared/application/transaction.runner';
import { InvalidInputDataException } from 'src/shared/domain/exceptions/invalid-input-data.exception';
import { MenuOutdatedException } from '../domain/exceptions/menu-outdated.exception';
import { MealSelection } from '../domain/meal-selection.entity';
import {
  I_MEAL_SELECTIONS_REPOSITORY,
  IMealSelectionsRepository,
  RichMealSelection,
} from '../domain/meal-selections.repository.interface';
import {
  CreateMealSelectionDto,
  ReplaceMySelectionsForWindowDto,
  UpdateMealSelectionDto,
} from './dto/meal-selection-input.dto';
import {
  DesiredRow,
  planReplacement,
  SavedRow,
} from './replace-selections.plan';

@Injectable()
export class MealSelectionsService {
  constructor(
    @Inject(I_MEAL_SELECTIONS_REPOSITORY)
    private readonly _repository: IMealSelectionsRepository,
    private readonly _mealSelectionWindowsService: MealSelectionWindowsService,
    private readonly _employeesService: EmployeesService,
    private readonly _menuItemsService: MenuItemsService,
    @Inject(I_LOGGER) private readonly _logger: ILogger,
    @Inject(I_TRANSACTION_RUNNER)
    private readonly _transactionRunner: ITransactionRunner,
  ) {}

  async create(
    identityId: string,
    dto: CreateMealSelectionDto,
  ): Promise<MealSelection> {
    const employee = await this._employeesService.findByIdentity(identityId);

    const mealSelectionWindow =
      await this._mealSelectionWindowsService.findOneInMyBusiness(
        dto.mealSelectionWindowId,
        identityId,
      );

    if (!mealSelectionWindow.isActive) {
      throw new InvalidInputDataException(
        'Meal selection window is not active',
      );
    }

    if (!mealSelectionWindow.targetDates.has(dto.date)) {
      throw new InvalidInputDataException(
        `Date ${dto.date} is not a valid target date for this meal selection window`,
      );
    }

    let menuItemPrice: number | null = null;
    if (dto.menuItemId) {
      const menuItem = await this._menuItemsService.findOne(dto.menuItemId);

      if (!mealSelectionWindow.menuPeriodIds.includes(menuItem.menuPeriodId)) {
        throw new InvalidInputDataException(
          `Menu item ${dto.menuItemId} does not belong to any menu period of window ${dto.mealSelectionWindowId}`,
        );
      }

      menuItemPrice = menuItem.price;
    }

    const mealSelection = MealSelection.create(
      employee.id,
      mealSelectionWindow.id,
      dto.date,
      dto.menuItemId,
      dto.quantity,
      menuItemPrice,
    );

    await this._repository.insert(mealSelection);
    this._logger.log(
      `Meal selection created: id=${mealSelection.id} employeeId=${employee.id} windowId=${dto.mealSelectionWindowId} date=${dto.date}`,
      MealSelectionsService.name,
    );

    return mealSelection;
  }

  findOne(id: string): Promise<MealSelection> {
    return this._repository.findOneByCriteriaOrThrow({ id });
  }

  async findByWindowInMyBusiness(
    windowId: string,
    identityId: string,
  ): Promise<MealSelection[]> {
    await this._mealSelectionWindowsService.findOneInMyBusiness(
      windowId,
      identityId,
    );
    return this._repository.findByWindow(windowId);
  }

  async findByEmployeeAndWindow(
    employeeId: string,
    windowId: string,
  ): Promise<MealSelection | null> {
    const results = await this._repository.findAllByEmployeeAndWindow(
      employeeId,
      windowId,
    );
    return results[0] ?? null;
  }

  async findMySelectionsForWindow(
    identityId: string,
    windowId: string,
  ): Promise<RichMealSelection[]> {
    const employee = await this._employeesService.findByIdentity(identityId);
    return this._repository.findRichByEmployeeAndWindow(employee.id, windowId);
  }

  async update(
    id: string,
    identityId: string,
    dto: UpdateMealSelectionDto,
  ): Promise<MealSelection> {
    const employee = await this._employeesService.findByIdentity(identityId);

    const mealSelection = await this._repository.findOneByCriteriaOrThrow({
      id,
      employeeId: employee.id,
    });

    const mealSelectionWindow = await this._mealSelectionWindowsService.findOne(
      mealSelection.mealSelectionWindowId,
    );

    if (!mealSelectionWindow.isActive) {
      throw new InvalidInputDataException(
        'Meal selection window is not active',
      );
    }

    let menuItemPrice: number | null | undefined = undefined;
    if (dto.menuItemId) {
      const menuItem = await this._menuItemsService.findOne(dto.menuItemId);

      if (!mealSelectionWindow.menuPeriodIds.includes(menuItem.menuPeriodId)) {
        throw new InvalidInputDataException(
          `Menu item ${dto.menuItemId} does not belong to any menu period of window ${mealSelection.mealSelectionWindowId}`,
        );
      }

      menuItemPrice = menuItem.price;
    } else if (dto.menuItemId === null) {
      menuItemPrice = null;
    }

    mealSelection.update(dto.menuItemId, dto.quantity, menuItemPrice);

    await this._repository.update(id, mealSelection);
    this._logger.log(
      `Meal selection updated: id=${id}`,
      MealSelectionsService.name,
    );

    return mealSelection;
  }

  /**
   * Replaces the employee's selections for a window with the given days, in one transaction.
   * Unchanged rows keep their id and price; a date left out (or with no items and not skipped)
   * loses its rows.
   */
  async replaceMineForWindow(
    identityId: string,
    windowId: string,
    dto: ReplaceMySelectionsForWindowDto,
  ): Promise<RichMealSelection[]> {
    const employeeId = await this._transactionRunner.run(async () => {
      const employee = await this._employeesService.findByIdentity(identityId);

      // Serialise concurrent confirms for this employee and window. Taken before the window
      // is loaded so the active check below sees state after any wait, not before it.
      await this._repository.lockForEmployeeAndWindow(employee.id, windowId);

      const window =
        await this._mealSelectionWindowsService.findOneInMyBusiness(
          windowId,
          identityId,
        );

      if (!window.isActive) {
        throw new SelectionWindowClosedException();
      }

      const seenDates = new Set<string>();
      for (const day of dto.days) {
        if (seenDates.has(day.date)) {
          throw new InvalidInputDataException(
            `Date ${day.date} appears more than once`,
          );
        }
        seenDates.add(day.date);

        if (!window.targetDates.has(day.date)) {
          throw new InvalidInputDataException(
            `Date ${day.date} is not a valid target date for this meal selection window`,
          );
        }
        if (day.skipped && day.menuItemIds.length > 0) {
          throw new InvalidInputDataException(
            `Date ${day.date} is skipped but has menu items`,
          );
        }
      }

      const menuItems = new Map(
        (
          await this._menuItemsService.findWithMealsByMenuPeriods(
            window.menuPeriodIds,
          )
        ).map((item) => [item.id, item]),
      );

      for (const day of dto.days) {
        for (const menuItemId of day.menuItemIds) {
          if (menuItems.get(menuItemId)?.day !== day.date) {
            throw new MenuOutdatedException(
              `Menu item ${menuItemId} is not on the menu of window ${windowId} for ${day.date}`,
            );
          }
        }
      }

      const desired: DesiredRow[] = [];
      for (const day of dto.days) {
        if (day.skipped) {
          desired.push({
            date: day.date,
            menuItemId: null,
            mealType: null,
            price: null,
          });
          continue;
        }

        const typesOfDay = new Set<MealType>();
        for (const menuItemId of day.menuItemIds) {
          const menuItem = menuItems.get(menuItemId)!;
          const mealType = menuItem.meal.type;
          if (typesOfDay.has(mealType)) {
            throw new InvalidInputDataException(
              `Date ${day.date} has more than one ${mealType} item`,
            );
          }
          typesOfDay.add(mealType);

          desired.push({
            date: day.date,
            menuItemId,
            mealType,
            price: menuItem.price ?? null,
          });
        }
      }

      const savedEntities = await this._repository.findAllByEmployeeAndWindow(
        employee.id,
        windowId,
      );
      const savedById = new Map(savedEntities.map((s) => [s.id, s]));
      const saved: SavedRow[] = savedEntities.map((s) => ({
        id: s.id,
        date: s.date,
        menuItemId: s.menuItemId,
        mealType:
          s.menuItemId !== null
            ? (menuItems.get(s.menuItemId)?.meal.type ?? null)
            : null,
      }));

      const plan = planReplacement(desired, saved);

      for (const { id, row } of plan.update) {
        const entity = savedById.get(id)!;
        entity.update(row.menuItemId, 1, row.price);
        await this._repository.update(id, entity);
      }

      if (plan.insert.length > 0) {
        await this._repository.insertMany(
          plan.insert.map((row) =>
            MealSelection.create(
              employee.id,
              windowId,
              row.date,
              row.menuItemId ?? undefined,
              row.menuItemId ? 1 : undefined,
              row.price,
            ),
          ),
        );
      }

      for (const id of plan.deleteIds) {
        await this._repository.delete(id);
      }

      this._logger.log(
        `Meal selections replaced: employeeId=${employee.id} windowId=${windowId} updated=${plan.update.length} inserted=${plan.insert.length} deleted=${plan.deleteIds.length}`,
        MealSelectionsService.name,
      );

      return employee.id;
    });

    return this._repository.findRichByEmployeeAndWindow(employeeId, windowId);
  }

  existsByEmployeeWindowWithSameMealTypeAndDateAs(
    employeeId: string,
    windowId: string,
    newMenuItemId: string,
  ): Promise<boolean> {
    return this._repository.existsByEmployeeWindowWithSameMealTypeAndDateAs(
      employeeId,
      windowId,
      newMenuItemId,
    );
  }
}
