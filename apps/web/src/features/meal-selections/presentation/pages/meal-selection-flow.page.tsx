import { useServices } from '@/shared/infrastructure/di/service.context';
import { useMySelectionsForWindow } from '@/features/meal-selections/application/use-my-selections.hook';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { MealType } from '@food-up/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DayStep } from './components/day-step';
import { FlowProgress } from './components/flow-progress';
import { SelectionSummary } from './components/selection-summary';
import { DaySelection, MenuItemOption } from './types';
import { buildItemsByType, randomizeDay, toReplaceSelectionsRequest } from './selection-flow.utils';

export default function MealSelectionFlowPage() {
  const { t } = useTranslation('meals');
  const { windowId } = useParams<{ windowId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { mealSelectionWindowService, mealSelectionService } = useServices();

  const { data: windowData, isLoading: windowLoading } = useQuery({
    queryKey: ['meal-selection-windows', 'current', windowId],
    queryFn: () => mealSelectionWindowService.getCurrent(),
    enabled: !!windowId,
  });

  const { data: existingSelections = [], isLoading: selectionsLoading } =
    useMySelectionsForWindow(windowId);

  const [daySelections, setDaySelections] = useState<DaySelection[]>([]);
  const [step, setStep] = useState<number>(0); // index into targetDates; targetDates.length = summary
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const initialized = useRef(false);

  // Initialise flow state once both window and existing selections are loaded
  useEffect(() => {
    if (!windowData || selectionsLoading || initialized.current) return;
    initialized.current = true;

    const activeDates = windowData.targetDates.filter((date) =>
      windowData.menuItems.some((item) => item.day === date),
    );

    const initial: DaySelection[] = activeDates.map((date) => {
      const existing = existingSelections.filter((s) => s.date === date);
      const choices: Partial<Record<MealType, string>> = {};
      let skipped = false;

      for (const s of existing) {
        if (s.menuItemId === null) {
          skipped = true;
        } else if (s.meal) {
          choices[s.meal.type] = s.menuItemId;
        }
      }

      return { date, skipped, choices };
    });

    setDaySelections(initial);
  }, [windowData, existingSelections]);

  const allItems: MenuItemOption[] = windowData
    ? windowData.menuItems.map((i) => ({
        id: i.id,
        name: i.meal.name,
        description: i.meal.description,
        type: i.meal.type,
        price: i.price,
        dietaryTags: i.meal.dietaryTags,
      }))
    : [];

  const activeDates = windowData
    ? windowData.targetDates.filter((date) =>
        windowData.menuItems.some((item) => item.day === date),
      )
    : [];

  const totalDays = activeDates.length;
  const isSummaryStep = step === totalDays;

  // ── Handlers ──────────────────────────────────────────────────────────────

  const handleChoose = useCallback((type: MealType, itemId: string) => {
    setDaySelections((prev) => {
      const next = [...prev];
      const current = next[step];
      const updatedChoices = { ...current.choices };
      if (updatedChoices[type] === itemId) {
        delete updatedChoices[type];
      } else {
        updatedChoices[type] = itemId;
      }
      next[step] = { ...current, skipped: false, choices: updatedChoices };
      return next;
    });
  }, [step]);

  const handleSkipDay = useCallback(() => {
    setDaySelections((prev) => {
      const next = [...prev];
      const current = next[step];
      const willSkip = !current.skipped;
      next[step] = { ...current, skipped: willSkip, choices: willSkip ? {} : current.choices };
      return next;
    });
  }, [step]);

  const handleRandomizeDay = useCallback((dayIndex: number) => {
    if (!windowData) return;
    const date = windowData.targetDates[dayIndex];
    const itemsByType = buildItemsByType(windowData.menuItems, date);
    setDaySelections((prev) => {
      const next = [...prev];
      next[dayIndex] = {
        ...next[dayIndex],
        skipped: false,
        choices: randomizeDay(itemsByType),
      };
      return next;
    });
  }, [windowData]);

  const handleRandomizeRemaining = useCallback(() => {
    if (!windowData) return;
    setDaySelections((prev) => {
      const next = [...prev];
      for (let i = step; i < totalDays; i++) {
        const date = windowData.targetDates[i];
        const itemsByType = buildItemsByType(windowData.menuItems, date);
        next[i] = { ...next[i], skipped: false, choices: randomizeDay(itemsByType) };
      }
      return next;
    });
  }, [windowData, step, totalDays]);

  const handleNext = useCallback(() => {
    setStep((s) => Math.min(s + 1, totalDays));
  }, [totalDays]);

  const handleBack = useCallback(() => {
    setStep((s) => Math.max(s - 1, 0));
  }, []);

  const handleEditDay = useCallback((index: number) => {
    setStep(index);
  }, []);

  const handleExit = useCallback(() => {
    navigate('/employee');
  }, [navigate]);

  // ── Submit ─────────────────────────────────────────────────────────────────

  const handleConfirm = useCallback(async () => {
    if (!windowId || !windowData) return;
    setSubmitError(null);
    setIsSubmitting(true);

    try {
      await mealSelectionService.replaceMineForWindow(
        windowId,
        toReplaceSelectionsRequest(daySelections),
      );

      queryClient.invalidateQueries({ queryKey: ['meal-selections', 'my', windowId] });
      queryClient.invalidateQueries({ queryKey: ['meal-selection-windows', 'relevant'] });
      navigate('/employee');
    } catch {
      setSubmitError(t('selectionFlow.saveError'));
    } finally {
      setIsSubmitting(false);
    }
  }, [daySelections, windowId, windowData, mealSelectionService, queryClient, navigate]);

  // ── Render ─────────────────────────────────────────────────────────────────

  if (windowLoading || selectionsLoading || daySelections.length === 0) {
    return (
      <div className="max-w-lg mx-auto py-4 space-y-4 px-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-2 w-full" />
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }

  const currentDate = activeDates[step];
  const currentSelection = daySelections[step];
  const itemsByType = currentDate
    ? buildItemsByType(windowData!.menuItems, currentDate)
    : {};

  const isDayComplete =
    !isSummaryStep &&
    (currentSelection?.skipped || Object.keys(currentSelection?.choices ?? {}).length > 0);

  // Slide direction tracked via step changes
  return (
    <div className="max-w-lg mx-auto py-4 px-4 flex flex-col gap-6 pb-10">
      {!isSummaryStep && (
        <>
          <FlowProgress
            current={step}
            total={totalDays}
            date={currentDate}
            onBack={step > 0 ? handleBack : undefined}
            onExit={handleExit}
          />

          <div className="animate-in fade-in slide-in-from-right-4 duration-200">
            <DayStep
              date={currentDate}
              itemsByType={itemsByType}
              selection={currentSelection}
              hasRemainingDays={step < totalDays - 1}
              onChoose={handleChoose}
              onSkipDay={handleSkipDay}
              onRandomizeDay={() => handleRandomizeDay(step)}
              onRandomizeRemaining={handleRandomizeRemaining}
            />
          </div>

          <Button className="w-full" size="lg" onClick={handleNext} disabled={!isDayComplete}>
            {step < totalDays - 1 ? t('selectionFlow.nextDay') : t('selectionFlow.reviewSelections')}
          </Button>
          {!isDayComplete && (
            <p className="text-center text-xs text-muted-foreground -mt-4">
              {t('selectionFlow.selectMealHint')}
            </p>
          )}
        </>
      )}

      {isSummaryStep && (
        <div className="animate-in fade-in slide-in-from-right-4 duration-200">
          <SelectionSummary
            selections={daySelections}
            allItems={allItems}
            onEditDay={handleEditDay}
            onConfirm={handleConfirm}
            isSubmitting={isSubmitting}
          />
          {submitError && (
            <p className="text-sm text-destructive text-center">{submitError}</p>
          )}
        </div>
      )}
    </div>
  );
}
