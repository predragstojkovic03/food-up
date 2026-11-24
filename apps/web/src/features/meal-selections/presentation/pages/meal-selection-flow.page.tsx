import { useServices } from '@/shared/infrastructure/di/service.context';
import { useMySelectionsForWindow } from '@/features/meal-selections/application/use-my-selections.hook';
import { useReplaceMySelections } from '@/features/meal-selections/application/use-replace-my-selections.hook';
import { HttpError } from '@/shared/infrastructure/http/http-error';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { MealType } from '@food-up/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DayStep } from './components/day-step';
import { FlowProgress } from './components/flow-progress';
import { SelectionSummary } from './components/selection-summary';
import { DaySelection, MenuItemOption } from './types';
import {
  buildInitialDaySelections,
  buildItemsByType,
  randomizeRange, toReplaceSelectionsRequest,
} from './selection-flow.utils';

export default function MealSelectionFlowPage() {
  const { t } = useTranslation('meals');
  const { windowId } = useParams<{ windowId: string }>();
  const navigate = useNavigate();
  const { mealSelectionWindowService } = useServices();

  const { data: windowData, isLoading: windowLoading, refetch: refetchWindow } = useQuery({
    queryKey: ['meal-selection-windows', 'current', windowId],
    queryFn: () => mealSelectionWindowService.getCurrent(),
    enabled: !!windowId,
  });

  const {
    data: existingSelections = [],
    isLoading: selectionsLoading,
    refetch: refetchMySelections,
  } = useMySelectionsForWindow(windowId);
  const mutation = useReplaceMySelections(windowId);

  const [daySelections, setDaySelections] = useState<DaySelection[]>([]);
  const [step, setStep] = useState<number>(0); // index into active days (targetDates with menu items); activeDates.length = summary
  const [notice, setNotice] = useState<string | null>(null);
  const [resetCount, setResetCount] = useState(0);
  const [recovering, setRecovering] = useState(false);
  const initialized = useRef(false);

  // Initialise flow state once both window and existing selections are loaded
  useEffect(() => {
    if (!windowData || windowData.id !== windowId || selectionsLoading || initialized.current) return;
    initialized.current = true;

    const activeDates = windowData.targetDates.filter((date) =>
      windowData.menuItems.some((item) => item.day === date),
    );

    const initial = buildInitialDaySelections(activeDates, windowData.menuItems, existingSelections);

    setDaySelections(initial);
  }, [windowData, windowId, existingSelections, selectionsLoading, resetCount]);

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
    setNotice(null);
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
    setDaySelections((prev) =>
      randomizeRange(prev, windowData.menuItems, dayIndex, dayIndex + 1),
    );
  }, [windowData]);

  const handleRandomizeRemaining = useCallback(() => {
    if (!windowData) return;
    setDaySelections((prev) =>
      randomizeRange(prev, windowData.menuItems, step, totalDays),
    );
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

  const handleSaveError = useCallback(
    async (error: unknown) => {
      if (error instanceof HttpError && error.status === 409) {
        setNotice(t('selectionFlow.menuChanged'));
        setRecovering(true);
        try {
          await Promise.all([refetchWindow(), refetchMySelections()]);
          // Re-run the init effect with fresh data; structural sharing may keep the
          // same data reference, so the reset must not rely on data changes alone.
          initialized.current = false;
          setResetCount((c) => c + 1);
          setStep(0);
        } finally {
          setRecovering(false);
        }
        return;
      }

      if (error instanceof HttpError && error.status === 400) {
        setRecovering(true);
        try {
          const result = await refetchWindow();
          const closed =
            result.isError ||
            !result.data ||
            result.data.id !== windowId ||
            new Date(result.data.endTime) < new Date();
          setNotice(t(closed ? 'selectionFlow.windowClosed' : 'selectionFlow.saveError'));
        } finally {
          setRecovering(false);
        }
        return;
      }

      setNotice(t('selectionFlow.saveError'));
    },
    [t, refetchWindow, refetchMySelections, windowId],
  );

  const handleConfirm = useCallback(() => {
    if (!windowId || !windowData || windowData.id !== windowId || mutation.isPending || recovering) return;
    setNotice(null);
    mutation.mutate(toReplaceSelectionsRequest(daySelections), {
      onSuccess: () => navigate('/employee'),
      onError: handleSaveError,
    });
  }, [daySelections, windowId, windowData, mutation, recovering, navigate, handleSaveError]);

  // ── Render ─────────────────────────────────────────────────────────────────

  if (!windowLoading && windowData && windowData.id !== windowId) {
    return (
      <div className="max-w-lg mx-auto py-4 px-4">
        <p className="text-sm text-destructive text-center">{t('selectionFlow.windowClosed')}</p>
      </div>
    );
  }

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
      {notice && <p className="text-sm text-destructive text-center">{notice}</p>}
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
            isSubmitting={mutation.isPending || recovering}
          />
        </div>
      )}
    </div>
  );
}
