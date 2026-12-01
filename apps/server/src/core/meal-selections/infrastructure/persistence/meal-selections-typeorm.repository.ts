import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Meal } from 'src/core/meals/infrastructure/persistence/meal.typeorm-entity';
import { MenuItem } from 'src/core/menu-items/infrastructure/persistence/menu-item.typeorm-entity';
import { InternalFailureException } from 'src/shared/domain/exceptions/internal-failure.exception';
import { TransactionContext } from 'src/shared/infrastructure/transaction-context';
import { TypeOrmRepository } from 'src/shared/infrastructure/typeorm.repository';
import { DataSource } from 'typeorm';
import { MealSelection } from '../../domain/meal-selection.entity';
import {
  IMealSelectionsRepository,
  RichMealSelection,
} from '../../domain/meal-selections.repository.interface';
import { MealSelectionTypeOrmMapper } from './meal-selection-typeorm.mapper';
import { MealSelection as MealSelectionPersistence } from './meal-selection.typeorm-entity';

@Injectable()
export class MealSelectionsTypeOrmRepository
  extends TypeOrmRepository<MealSelection, MealSelectionPersistence>
  implements IMealSelectionsRepository
{
  constructor(
    @InjectDataSource() dataSource: DataSource,
    transactionContext: TransactionContext,
  ) {
    super(
      dataSource,
      MealSelectionPersistence,
      new MealSelectionTypeOrmMapper(),
      transactionContext,
    );
  }

  async lockForEmployeeAndWindow(
    employeeId: string,
    windowId: string,
  ): Promise<void> {
    const manager = this._transactionContext.getManager();
    if (!manager) {
      throw new InternalFailureException(
        'Locking selections requires an active transaction: an advisory xact lock outside one is released immediately',
      );
    }
    await manager.query(
      'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
      [employeeId, windowId],
    );
  }

  async findByWindow(windowId: string): Promise<MealSelection[]> {
    const entities = await this._repository.find({
      where: { mealSelectionWindow: { id: windowId } } as any,
    });
    return entities.map((e) => this._mapper.toDomain(e));
  }

  async findAllByEmployeeAndWindow(
    employeeId: string,
    windowId: string,
  ): Promise<MealSelection[]> {
    const entities = await this._repository.find({
      where: {
        employeeId,
        mealSelectionWindow: { id: windowId },
      } as any,
    });
    return entities.map((e) => this._mapper.toDomain(e));
  }

  async findRichByEmployeeAndWindow(
    employeeId: string,
    windowId: string,
  ): Promise<RichMealSelection[]> {
    const entities = await this._repository.find({
      where: {
        employeeId,
        mealSelectionWindow: { id: windowId },
      } as any,
      relations: ['menuItem', 'menuItem.meal'],
    });

    return entities.map((e) => ({
      id: e.id,
      date: e.date,
      mealSelectionWindowId: e.mealSelectionWindow.id,
      menuItemId: e.menuItem?.id ?? null,
      quantity: e.quantity,
      meal: e.menuItem?.meal
        ? { name: e.menuItem.meal.name, type: e.menuItem.meal.type }
        : null,
    }));
  }

  async existsByEmployeeWindowWithSameMealTypeAndDateAs(
    employeeId: string,
    windowId: string,
    newMenuItemId: string,
  ): Promise<boolean> {
    const count = await this._repository
      .createQueryBuilder('ms')
      .innerJoin('ms.menuItem', 'existingMi')
      .innerJoin('existingMi.meal', 'existingMeal')
      .innerJoin(MenuItem, 'newMi', 'newMi.id = :newMenuItemId', {
        newMenuItemId,
      })
      // meal_id is the FK TypeORM derives from the `meal` relation via SnakeNamingStrategy
      .innerJoin(Meal, 'newMeal', 'newMeal.id = newMi.meal_id')
      .where('ms.employeeId = :employeeId', { employeeId })
      .andWhere('ms.mealSelectionWindowId = :windowId', { windowId })
      .andWhere('ms.date = newMi.day')
      .andWhere('existingMeal.type = newMeal.type')
      .getCount();
    return count > 0;
  }
}
