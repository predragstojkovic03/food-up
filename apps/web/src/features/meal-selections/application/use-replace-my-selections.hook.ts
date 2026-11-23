import { useServices } from '@/shared/infrastructure/di/service.context';
import { IReplaceMySelectionsForWindow } from '@food-up/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';

export function useReplaceMySelections(windowId: string | undefined) {
  const { mealSelectionService } = useServices();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: IReplaceMySelectionsForWindow) =>
      mealSelectionService.replaceMineForWindow(windowId!, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['meal-selections', 'my', windowId] });
      queryClient.invalidateQueries({ queryKey: ['meal-selection-windows', 'relevant'] });
    },
  });
}
