import { Entity } from 'src/shared/domain/entity';
import { InvalidInputDataException } from 'src/shared/domain/exceptions/invalid-input-data.exception';
import { InvalidOperationException } from 'src/shared/domain/exceptions/invalid-operation.exception';
import { generateId } from 'src/shared/domain/generate-id';
import { MealSelectionWindowCreatedEvent } from './events/meal-selection-window-created.event';
import { MealSelectionWindowUpdatedEvent } from './events/meal-selection-window-updated.event';

export class MealSelectionWindow extends Entity {
  static create(
    startTime: Date,
    endTime: Date,
    targetDates: Set<string>,
    businessId: string,
    menuPeriodIds: string[],
    notifyOnDeadline: boolean = false,
  ): MealSelectionWindow {
    const window = new MealSelectionWindow(
      generateId(),
      startTime,
      endTime,
      targetDates,
      businessId,
      menuPeriodIds,
      true, // New windows are locked by default until explicitly unlocked
      notifyOnDeadline,
    );
    window.addDomainEvent(new MealSelectionWindowCreatedEvent(window.id));
    return window;
  }

  static reconstitute(
    id: string,
    startTime: Date,
    endTime: Date,
    targetDates: Set<string>,
    businessId: string,
    menuPeriodIds: string[],
    isLocked: boolean,
    notifyOnDeadline: boolean = false,
  ): MealSelectionWindow {
    return new MealSelectionWindow(
      id,
      startTime,
      endTime,
      targetDates,
      businessId,
      menuPeriodIds,
      isLocked,
      notifyOnDeadline,
    );
  }

  private constructor(
    id: string,
    startTime: Date,
    endTime: Date,
    targetDates: Set<string>,
    businessId: string,
    menuPeriodIds: string[],
    isLocked: boolean,
    notifyOnDeadline: boolean = false,
  ) {
    super();
    MealSelectionWindow.verifyInputs(menuPeriodIds, startTime, endTime);
    this.id = id;
    this.startTime = startTime;
    this.endTime = endTime;
    this.businessId = businessId;
    this.menuPeriodIds = menuPeriodIds;
    this.targetDates = targetDates;
    this.isLocked = isLocked;
    this.notifyOnDeadline = notifyOnDeadline;
  }

  update(
    startTime?: Date,
    endTime?: Date,
    businessId?: string,
    menuPeriodIds?: string[],
    targetDates?: Set<string>,
    isLocked?: boolean,
    notifyOnDeadline?: boolean,
    notifyEmployees?: boolean,
  ): this {
    MealSelectionWindow.verifyInputs(
      menuPeriodIds ?? this.menuPeriodIds,
      startTime ?? this.startTime,
      endTime ?? this.endTime,
    );

    if (
      startTime !== undefined &&
      startTime.getTime() !== this.startTime.getTime() &&
      this.hasStarted
    ) {
      throw new InvalidOperationException(
        'Cannot change the start time once the window has opened',
      );
    }
    if (
      endTime !== undefined &&
      endTime.getTime() !== this.endTime.getTime() &&
      this.hasStarted
    ) {
      throw new InvalidOperationException(
        'Cannot change the deadline once the window has opened',
      );
    }
    if (this.isOpen) {
      if (
        targetDates !== undefined &&
        !MealSelectionWindow.sameSet(targetDates, this.targetDates)
      ) {
        throw new InvalidOperationException(
          'Cannot change the target dates while the window is open',
        );
      }
      if (
        menuPeriodIds !== undefined &&
        !MealSelectionWindow.sameSet(menuPeriodIds, this.menuPeriodIds)
      ) {
        throw new InvalidOperationException(
          'Cannot change the menu periods while the window is open',
        );
      }
    }

    this.startTime = startTime ?? this.startTime;
    this.endTime = endTime ?? this.endTime;
    this.businessId = businessId ?? this.businessId;
    this.menuPeriodIds = menuPeriodIds ?? this.menuPeriodIds;
    this.targetDates = targetDates ?? this.targetDates;
    this.isLocked = isLocked ?? this.isLocked;
    this.notifyOnDeadline = notifyOnDeadline ?? this.notifyOnDeadline;

    this.addDomainEvent(
      new MealSelectionWindowUpdatedEvent({
        mealSelectionWindowId: this.id,
        businessId: this.businessId,
        endTime: this.endTime,
        isLocked: this.isLocked,
        notifyOnDeadline: this.notifyOnDeadline,
        notifyEmployees: notifyEmployees ?? false,
      }),
    );
    return this;
  }

  public get hasStarted(): boolean {
    return new Date() >= this.startTime;
  }

  public get isOpen(): boolean {
    return this.hasStarted && this.isActive;
  }

  public get isActive(): boolean {
    return !this.isPastDeadline && !this.isLocked;
  }

  public get isPastDeadline(): boolean {
    const now = new Date();
    return now > this.endTime;
  }

  readonly id: string;
  startTime: Date;
  endTime: Date;

  targetDates: Set<string>;
  businessId: string;
  menuPeriodIds: string[];
  isLocked: boolean;
  notifyOnDeadline: boolean;

  private static sameSet(a: Iterable<string>, b: Iterable<string>): boolean {
    const setA = new Set(a);
    const setB = new Set(b);
    return setA.size === setB.size && [...setA].every((x) => setB.has(x));
  }

  private static verifyInputs(
    menuPeriodIds: string[],
    startTime: Date,
    endTime: Date,
  ) {
    if (menuPeriodIds.length === 0) {
      throw new InvalidInputDataException(
        'MealSelectionWindow must have at least one menu period ID.',
      );
    }

    if (startTime >= endTime) {
      throw new InvalidInputDataException(
        'MealSelectionWindow startTime must be before endTime.',
      );
    }
  }
}
