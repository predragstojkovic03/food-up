import {
  IMealSelectionResponse,
  IMyMealSelectionResponse,
  IReplaceMySelectionsForWindow,
  IWindowDailyOverviewItem,
} from '@food-up/shared';

export interface IMealSelectionService {
  getByWindow(windowId: string): Promise<IMealSelectionResponse[]>;
  getMySelectionsForWindow(windowId: string): Promise<IMyMealSelectionResponse[]>;
  getDailyOverview(windowId: string): Promise<IWindowDailyOverviewItem[]>;
  replaceMineForWindow(
    windowId: string,
    body: IReplaceMySelectionsForWindow,
  ): Promise<IMyMealSelectionResponse[]>;
}
