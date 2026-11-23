import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { MealSelectionWindowsService } from 'src/core/meal-selection-windows/application/meal-selection-windows.service';
import { MealsService } from 'src/core/meals/application/meals.service';
import { MenuPeriodsService } from 'src/core/menu-periods/application/menu-periods.service';
import { SuppliersService } from 'src/core/suppliers/application/suppliers.service';
import { InvalidInputDataException } from 'src/shared/domain/exceptions/invalid-input-data.exception';
import { InvalidOperationException } from 'src/shared/domain/exceptions/invalid-operation.exception';
import { MenuItem } from '../domain/menu-item.entity';
import {
  I_MENU_ITEMS_REPOSITORY,
  IMenuItemsRepository,
} from '../domain/menu-items.repository.interface';
import { MenuItemWithMealDto } from './queries/dto/find-menu-items-with-meals.dto';
import { MenuItemsQueryService } from './queries/menu-items-query.service';

@Injectable()
export class MenuItemsService {
  constructor(
    @Inject(I_MENU_ITEMS_REPOSITORY)
    private readonly _repository: IMenuItemsRepository,
    private readonly _menuItemsQueryService: MenuItemsQueryService,
    private readonly _mealsService: MealsService,
    private readonly _menuPeriodsService: MenuPeriodsService,
    private readonly _suppliersService: SuppliersService,
    @Inject(forwardRef(() => MealSelectionWindowsService))
    private readonly _mealSelectionWindowsService: MealSelectionWindowsService,
  ) {}

  async create(
    dto: {
      price?: number | null;
      menuPeriodId: string;
      day: string;
      mealId: string;
    },
    identityId: string,
  ): Promise<MenuItem> {
    const meal = await this._mealsService.findOne(dto.mealId);

    const menuPeriod = await this._menuPeriodsService.findOne(dto.menuPeriodId);
    await this._suppliersService.assertCanManage(
      menuPeriod.supplierId,
      identityId,
    );
    await this._assertNoActiveWindow(menuPeriod.id, 'create menu items');

    if (menuPeriod.supplierId !== meal.supplierId) {
      throw new InvalidInputDataException(
        `Meal with ID ${meal.id} does not belong to the supplier of menu period ${dto.menuPeriodId}`,
      );
    }

    const existingMealOnSameDay = await this._repository.findOneByCriteria({
      menuPeriodId: dto.menuPeriodId,
      day: dto.day,
      mealId: meal.id,
    });

    if (existingMealOnSameDay) {
      throw new InvalidInputDataException(
        `Meal with ID ${meal.id} is already assigned to menu period ${dto.menuPeriodId} on day ${dto.day}`,
      );
    }

    const menuItem = MenuItem.create(
      meal.price ?? null,
      dto.menuPeriodId,
      dto.day,
      meal.id,
    );

    await this._repository.insert(menuItem);

    return menuItem;
  }

  async findByMenuPeriod(
    menuPeriodId: string,
    identityId: string,
  ): Promise<MenuItem[]> {
    const menuPeriod = await this._menuPeriodsService.findOne(menuPeriodId);
    await this._suppliersService.assertCanView(
      menuPeriod.supplierId,
      identityId,
    );
    return this._repository.findByCriteria({ menuPeriodId } as any);
  }

  async findOne(id: string): Promise<MenuItem> {
    return this._repository.findOneByCriteriaOrThrow({ id });
  }

  async update(
    id: string,
    dto: { price?: number | null; day?: string },
    identityId: string,
  ): Promise<MenuItem> {
    const menuItem = await this.findOne(id);
    await this._assertCanManageMenuPeriod(menuItem.menuPeriodId, identityId);

    if (dto.price !== undefined) {
      await this._assertNoActiveWindow(menuItem.menuPeriodId, 'change price');
      menuItem.price = dto.price;
    }

    if (dto.day !== undefined) {
      await this._assertNoActiveWindow(menuItem.menuPeriodId, 'change day');
      menuItem.day = dto.day;
    }

    await this._repository.update(id, menuItem);

    return menuItem;
  }

  findWithMealsByMenuPeriods(
    menuPeriodIds: string[],
  ): Promise<MenuItemWithMealDto[]> {
    return this._menuItemsQueryService.findWithMealsByMenuPeriodIds(
      menuPeriodIds,
    );
  }

  findBulkByMenuPeriodIds(menuPeriodIds: string[]): Promise<MenuItem[]> {
    return this._repository.findBulkByMenuPeriodIdsWithMeal(menuPeriodIds);
  }

  async delete(id: string, identityId: string): Promise<void> {
    const menuItem = await this.findOne(id);
    await this._assertCanManageMenuPeriod(menuItem.menuPeriodId, identityId);
    await this._assertNoActiveWindow(
      menuItem.menuPeriodId,
      'delete menu items',
    );
    return this._repository.delete(id);
  }

  private async _assertNoActiveWindow(
    menuPeriodId: string,
    action: string,
  ): Promise<void> {
    const locked =
      await this._mealSelectionWindowsService.existsActiveByMenuPeriodId(
        menuPeriodId,
      );
    if (locked) {
      throw new InvalidOperationException(
        `Cannot ${action} while a meal selection window referencing this menu period is active.`,
      );
    }
  }

  private async _assertCanManageMenuPeriod(
    menuPeriodId: string,
    identityId: string,
  ): Promise<void> {
    const menuPeriod = await this._menuPeriodsService.findOne(menuPeriodId);
    await this._suppliersService.assertCanManage(
      menuPeriod.supplierId,
      identityId,
    );
  }
}
