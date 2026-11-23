# Atomic Meal Selection Confirm Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the wizard's one-request-per-selection confirm with a single idempotent `PUT` that saves all of an employee's selections for a window in one transaction. Lock the manager edits that could conflict with it, and fix the randomize bug.

**Architecture:**
- **Server:** `MealSelectionsService.replaceMineForWindow` validates the whole request, then diffs the desired state against the saved rows inside `ITransactionRunner.run` (keep, update in place, insert, delete). Domain exceptions carry no HTTP concerns; `DomainExceptionFilter` maps them to statuses through `instanceof` on their base class.
- **Web:** the wizard sends one request through a `useMutation` hook, and reacts to the status code: 409 restarts the wizard, 400 checks whether the window has closed.

**Tech Stack:** NestJS 11, TypeORM 0.3, class-validator, Jest + Testcontainers (e2e); React 19, TanStack Query, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-06-atomic-selection-confirm-design.md`

## Global Constraints

- **Endpoint:** `PUT /api/meal-selections/my/window/:windowId`, employee identity only. It returns `200` with `IMyMealSelectionResponse[]`, the same shape as `GET /meal-selections/my/window/:windowId`.
- **Request body:** `{ days: Array<{ date: string; skipped: boolean; menuItemIds: string[] }> }`.
- **Quantity:** always 1 for meal rows. Skip rows have `menuItemId` null, quantity null and price null.
- **Unchanged selections keep their `id` and price snapshot. Never delete and re-insert everything.**
- **Domain exceptions carry no status and no error code, and the response body gets no `code` field.**
- **Status mapping:**

  | Exception | Status |
  |---|---|
  | `OutdatedStateException` and its subclasses | 409 |
  | `SelectionWindowClosedException` (via `InvalidOperationException`) | 400 |
  | malformed request | 400 |
  | foreign or unknown window | 404 |
- `POST /meal-selections` and `PATCH /meal-selections/:id` get `@Disabled` (404). Their handlers, service methods and shared types stay.
- **Follow the DDD layer rules from `CLAUDE.md`.** `npm run lint` must pass, and server code must be Prettier-formatted (`npm run lint:fix --workspace=apps/server`).
- **Commits:** never add a `Co-Authored-By` trailer.
- **Tests are written before the code they cover.** A failing test means the code is wrong, not the test.

**Deviation from the spec (planner's call, flagged to the user):**
- The spec locks a window's `targetDates`/`menuPeriodIds` "while the window is active (`isActive`)".
- `isActive` ignores `startTime`, so following it literally would also block edits before a window has opened, and the spec says those are fine.
- This plan locks them only while the window is **open**: `startTime <= now`, and `isActive` is true.

## Review Focus

1. **Confirming a day that already holds duplicate rows of one meal type** (left over from the old bug). The employee expects exactly one row afterwards, with the extra deleted. Tested in Task 3 (`collapses leftover duplicates`).
2. **A saved row whose menu item is no longer in the window's menu** (it can't be matched by meal type). The confirm must still succeed: the stale row is deleted and the new one inserted, rather than crashing. Tested in Task 3 (`deletes a saved row whose menu item is no longer in the window`).
3. **A manager form resending an unchanged `endTime`, `targetDates` or `menuPeriodIds`** on an open window, for example while toggling `isLocked`. The employee and the manager expect that to succeed, so the locks must compare values, not check whether a field is present. Tested in Task 5 (`allows resending unchanged values`).
4. **Pressing confirm twice quickly, or retrying after a network error.** The employee expects no duplicates. Covered by idempotency in Task 2 (`same body twice`); the button is also disabled while the mutation is pending (Task 9).
5. **A 409 whose refetched data is structurally equal to what the wizard had.** TanStack's structural sharing keeps the same object reference, so an init effect keyed only on the data would not re-run. The wizard must still reset to step 0. Handled with an explicit reset counter in Task 9, and checked manually in Task 10.

---

## File Structure

**Server: create**
- `apps/server/src/shared/domain/exceptions/outdated-state.exception.ts`: the shared base for "the request was built from data that has since changed".
- `apps/server/src/core/meal-selections/domain/exceptions/menu-outdated.exception.ts`
- `apps/server/src/core/meal-selection-windows/domain/exceptions/selection-window-closed.exception.ts`
- `apps/server/src/core/meal-selections/application/replace-selections.plan.ts`: a pure diff function (desired state vs saved rows), so the algorithm is unit-testable without mocks.
- `apps/server/src/core/meal-selections/application/replace-selections.plan.spec.ts`
- `apps/server/src/core/meal-selections/presentation/rest/dto/replace-my-selections.dto.ts`
- `apps/server/test/e2e/meal-selection-confirm.e2e-spec.ts`
- `apps/server/test/e2e/edit-locks.e2e-spec.ts`

**Server: modify**
- `apps/server/src/shared/infrastructure/domain-exception-filter.ts` (+ spec)
- `apps/server/src/core/meal-selections/application/meal-selections.service.ts` (+ spec)
- `apps/server/src/core/meal-selections/application/dto/meal-selection-input.dto.ts`
- `apps/server/src/core/meal-selections/presentation/rest/meal-selections.controller.ts`
- `apps/server/src/core/meal-selection-windows/domain/meal-selection-window.entity.ts` (+ new `meal-selection-window.entity.spec.ts`)
- `apps/server/src/core/menu-items/application/menu-items.service.ts` (+ spec, if present)
- `apps/server/test/e2e/ordering-cycle.e2e-spec.ts`, `apps/server/test/e2e/authorization.e2e-spec.ts`
- `shared/src/interfaces/meal-selection.ts`

**Web: create**
- `apps/web/src/features/meal-selections/presentation/pages/selection-flow.utils.ts`: holds `TYPE_ORDER`, `buildItemsByType`, `randomizeDay`, `randomizeRange` and `toReplaceSelectionsRequest`, moved out of the page.
- `apps/web/src/features/meal-selections/presentation/pages/selection-flow.utils.test.ts`
- `apps/web/src/features/meal-selections/application/use-replace-my-selections.hook.ts`

**Web: modify**
- `apps/web/src/shared/infrastructure/http/http-client.ts`: add `put`.
- `apps/web/src/features/meal-selections/domain/meal-selection-service.interface.ts`, `.../infrastructure/meal-selection.service.ts`
- `apps/web/src/features/meal-selections/presentation/pages/meal-selection-flow.page.tsx`, `.../pages/types.ts`
- `apps/web/src/i18n/en/meals.json`, `apps/web/src/i18n/sr/meals.json`

Commands below assume the repo root. The server unit tests are `npx jest <path>` from `apps/server`. The e2e tests are `npm run test:e2e --workspace=apps/server -- <file>` and need Docker.

---

### Task 1: Exception hierarchy and `instanceof` filter

**Files:**
- Create: `apps/server/src/shared/domain/exceptions/outdated-state.exception.ts`
- Create: `apps/server/src/core/meal-selections/domain/exceptions/menu-outdated.exception.ts`
- Create: `apps/server/src/core/meal-selection-windows/domain/exceptions/selection-window-closed.exception.ts`
- Modify: `apps/server/src/shared/infrastructure/domain-exception-filter.ts` (`getStatus`)
- Test: `apps/server/src/shared/infrastructure/domain-exception-filter.spec.ts`

**Interfaces:**
- Produces:
  - `class OutdatedStateException extends DomainException { constructor(message = 'The data this request was based on has changed') }`
  - `class MenuOutdatedException extends OutdatedStateException { constructor(message = 'The menu has changed since the selections were made') }`
  - `class SelectionWindowClosedException extends InvalidOperationException { constructor(message = 'Meal selection window is not open') }`

- [ ] **Step 1: Write the failing tests.** Add rows to the existing `it.each` in `domain-exception-filter.spec.ts`. The subclasses are declared inline in the spec, so that the shared filter test does not import feature modules:

```ts
class SomeOutdated extends OutdatedStateException {}
class SomeInvalidOperation extends InvalidOperationException {}
class SomeNotFound extends EntityInstanceNotFoundException {}
// rows:
['OutdatedStateException', new OutdatedStateException(), HttpStatus.CONFLICT],
['subclass of OutdatedStateException', new SomeOutdated(), HttpStatus.CONFLICT],
['subclass of InvalidOperationException', new SomeInvalidOperation('x'), HttpStatus.BAD_REQUEST],
['subclass of EntityInstanceNotFoundException', new SomeNotFound(), HttpStatus.NOT_FOUND],
```

- [ ] **Step 2: Run the tests to confirm they fail.** From `apps/server`, run `npx jest src/shared/infrastructure/domain-exception-filter.spec.ts`. Expected: the 4 new rows FAIL, getting 500.
- [ ] **Step 3: Create the three exception classes, then rewrite `getStatus`** as an `instanceof` chain, keeping the existing mappings and adding `OutdatedStateException → 409`. Order does not matter today, because no base extends another base, but keep each check on the base class.
- [ ] **Step 4: Run the tests to confirm they pass.** Run the same command. Expected: all PASS.
- [ ] **Step 5: Commit.** Run `git commit -m "feat(server): map domain exceptions by base class and add outdated-state exceptions"`.

---

### Task 2: E2E tests for the confirm endpoint (written first, failing)

This task pins the intended behaviour before any implementation. Every test fails at the end of this task.

**Files:**
- Modify: `shared/src/interfaces/meal-selection.ts`
- Create: `apps/server/test/e2e/meal-selection-confirm.e2e-spec.ts`

**Interfaces:**
- Produces (shared):

```ts
export interface IReplaceMySelectionsDay { date: string; skipped: boolean; menuItemIds: string[]; }
export interface IReplaceMySelectionsForWindow { days: IReplaceMySelectionsDay[]; }
```

- [ ] **Step 1: Add the shared interfaces,** then build shared with `npm run build --workspace=shared`. If the workspace name differs, check the root `package.json`.

- [ ] **Step 2: Write the e2e spec.**

**Fixture,** built with `TestData`, following `ordering-cycle.e2e-spec.ts`:
- business Acme;
- employees `ana` and `bob`;
- a managed supplier, and one menu period covering `D1 = '2027-03-01'` and `D2 = '2027-03-02'`;
- menu items: `lunchA1` and `lunchB1` (Lunch, D1), `soup1` (Soup, D1), `lunchA2` (Lunch, D2);
- a second period, **not** in the window, with `foreign1` (Lunch, D1);
- an open window: `startTime: now - 60s`, `endTime: now + 1h`, the first period only, `targetDates: [D1, D2]`;
- other business B, with its own open window `windowB`.

Each test resets selections with `DELETE FROM meal_selection` through `t.dataSource.query` in `beforeEach`.

**Helpers:**
- `put(who, windowId, days)` → `t.http().put('/api/meal-selections/my/window/'+windowId).set('Authorization', bearer(who)).send({ days })`
- `mine(who)` → GET `my/window/:windowId`, sorted by `date`, then by `meal?.type`

**Tests,** with their names and assertions:
- `saves meals on several days and a skipped day`: send `[{D1, false, [lunchA1, soup1]}, {D2, true, []}]` → 200. `mine(ana)` has 3 rows:
  - D1 lunchA1, quantity 1;
  - D1 soup1, quantity 1;
  - D2 with `menuItemId: null`, `meal: null`.

  The response body equals `mine(ana).body`, as sets compared by id.
- `is idempotent: the same body twice leaves the same rows with the same ids`: two identical PUTs. The ids are equal and the row count is unchanged.
- `changing a meal keeps the row id and updates the meal and price`: send D1 `[lunchA1]` and remember its id. Then send D1 `[lunchB1]`. Same id; `menuItemId === lunchB1.id`. Check the price via `SELECT price FROM meal_selection WHERE id=$1`; it equals `lunchB1.price`.
- `unticking a saved meal deletes it`: send D1 `[lunchA1, soup1]`, then D1 `[lunchA1]` → only lunchA1 is left on D1.
- `skipping a day that had two meals leaves exactly one skip row`: first send `[lunchA1, soup1]`, then `skipped: true` → D1 has one row, with `menuItemId: null`.
- `un-skipping a day removes the skip row and saves the meals`
- `leaving a date out removes its rows`: send D1 and D2, then only D1 → no D2 rows.
- `collapses leftover duplicates`: seed with `t.data.selection(window, ana, D1, lunchA1)` twice, then PUT D1 `[lunchA1]` → exactly one D1 row.
- `rejects a menu item from a period outside the window with 409 and saves nothing`: first save D1 `[lunchA1]`. Then send `[{D1, false, [lunchB1]}, {D2, false, [foreign1]}]` → 409, and `mine` still shows only D1 lunchA1.
- `rejects a menu item for a different day with 409 and saves nothing`: D1 `[lunchA2]` → 409.
- `rejects an unknown menu item id with 409`
- `rejects a closed window with 400 and saves nothing`: `UPDATE meal_selection_window SET end_time = now() - interval '1 minute'`. Restore it in a `finally` block, or use a separate window.
- `rejects a locked window with 400 and saves nothing`
- Malformed requests return 400 and save nothing (`it.each`):
  - duplicate date;
  - `skipped: true` with items;
  - two Lunch items on one day (`[lunchA1, lunchB1]`);
  - date `'2027-03-05'`, which is not in the window;
  - missing `days`;
  - `menuItemIds` not an array.
- `returns 404 for another business's window`: `put(ana, windowB.id, …)` → 404.
- `does not touch another employee's rows`: Bob saves D1 `[lunchA1]`; Ana confirms D1 skipped → Bob's row is unchanged (same id, same item).
- `old per-selection endpoints are disabled`: `POST /api/meal-selections` → 404, and `PATCH /api/meal-selections/<any id>` → 404.

- [ ] **Step 3: Run the tests to confirm they fail.** Run `npm run test:e2e --workspace=apps/server -- meal-selection-confirm`. Expected: every test FAILS. PUT gives 404, because the route doesn't exist yet. The "disabled" test fails because POST returns 201 or 400.
- [ ] **Step 4: Commit.** Run `git commit -m "test(server): pin atomic meal selection confirm behaviour"`.

---

### Task 3: Pure diff and `replaceMineForWindow` service method

**Files:**
- Create: `apps/server/src/core/meal-selections/application/replace-selections.plan.ts` (+ `.spec.ts`)
- Modify: `apps/server/src/core/meal-selections/application/dto/meal-selection-input.dto.ts`
- Modify: `apps/server/src/core/meal-selections/application/meal-selections.service.ts` (+ `meal-selections.service.spec.ts`)

**Interfaces:**
- Consumes:
  - `MenuOutdatedException` and `SelectionWindowClosedException` (Task 1);
  - `MenuItemsService.findWithMealsByMenuPeriods(menuPeriodIds): Promise<MenuItemWithMealDto[]>` (existing; has `id`, `day`, `price?`, `meal.type`);
  - `IMealSelectionsRepository.findAllByEmployeeAndWindow`, `findRichByEmployeeAndWindow`, `insertMany`, `update`, `delete` (existing);
  - `I_TRANSACTION_RUNNER` / `ITransactionRunner` from `src/shared/application/transaction.runner.ts`.
- Produces:
  - In `meal-selection-input.dto.ts`: `export interface ReplaceMySelectionsForWindowDto { days: { date: string; skipped: boolean; menuItemIds: string[] }[] }`
  - In `replace-selections.plan.ts`:

```ts
export type DesiredRow = { date: string; menuItemId: string | null; mealType: MealType | null; price: number | null };
export type SavedRow = { id: string; date: string; menuItemId: string | null; mealType: MealType | null };
export interface ReplacePlan {
  update: { id: string; row: DesiredRow }[];
  insert: DesiredRow[];
  deleteIds: string[];
}
export function planReplacement(desired: DesiredRow[], saved: SavedRow[]): ReplacePlan;
```

  - `MealSelectionsService.replaceMineForWindow(identityId: string, windowId: string, dto: ReplaceMySelectionsForWindowDto): Promise<RichMealSelection[]>`

- [ ] **Step 1: Write the failing `planReplacement` tests** in `replace-selections.plan.spec.ts`. Each `it` builds `desired`/`saved` literals and asserts the whole `ReplacePlan` with `toEqual`. Ids in the arrays are sorted.
  - `keeps an exact match untouched` → `{update: [], insert: [], deleteIds: []}`
  - `keeps an exact skip match untouched`
  - `updates a saved row of the same meal type in place`: saved `{id:'s1', D1, A, Lunch}`, desired `{D1, B, Lunch}` → `update: [{id:'s1', row: desired}]`
  - `inserts a desired row with no saved counterpart`
  - `deletes a saved row with no desired counterpart`
  - `collapses leftover duplicates`: saved has two `{D1, A, Lunch}` → keep one, delete the other
  - `replaces meals with a skip`: saved Lunch+Soup, desired skip → `insert: [skip]`, `deleteIds: [both]`
  - `replaces a skip with meals`
  - `deletes a saved row whose menu item is no longer in the window`: saved `{mealType: null, menuItemId: 'gone'}`, desired `{D1, A, Lunch}` → insert A, delete the saved row
  - `never matches across dates`

- [ ] **Step 2: Run the tests to confirm they fail.** Run `npx jest src/core/meal-selections/application/replace-selections.plan.spec.ts`. Expected: FAIL, with the module not found.

- [ ] **Step 3: Implement `planReplacement`.** The algorithm, per date, takes three passes over the copies of both lists:
  1. **Exact match** on the same `date` and the same `menuItemId`, where null matches null. Pair them off, and produce nothing.
  2. **Remaining desired meal rows** (`menuItemId !== null`): take the first remaining saved row with the same `date`, a non-null `mealType` equal to the desired one, and a non-null `menuItemId`. Pair them off as an `update`.
  3. **Leftovers:** remaining desired rows become `insert`; remaining saved rows become `deleteIds`.

  The skip↔meal transitions take the insert+delete route. That is the builder's call the spec allows.

- [ ] **Step 4: Run the tests to confirm they pass.** Run the same command. Expected: PASS.

- [ ] **Step 5: Write the failing service tests** in `meal-selections.service.spec.ts`:
  - Add `mockTransactionRunner = { run: jest.fn((work) => work()) }` and pass it to the constructor, in the position chosen in Step 7.
  - Mock `mockMenuItemsService.findWithMealsByMenuPeriods`.
  - Extend `mockRepository` with `findAllByEmployeeAndWindow`, `findRichByEmployeeAndWindow`, `insertMany` and `delete`.

  `describe('replaceMineForWindow()')`:
  - `runs all writes inside one transaction`: assert `run` was called once, and that `insertMany`/`update`/`delete` were called only while inside it. Set a flag in the `run` mock to check this.
  - `throws SelectionWindowClosedException when the window is not active and writes nothing`
  - `throws MenuOutdatedException for an id not among the window's menu items`
  - `throws MenuOutdatedException when the item's day differs from the request date`
  - `throws InvalidInputDataException`, each with nothing written:
    - for a duplicate date;
    - for skipped with items;
    - for two items of one meal type on one day;
    - for a date not in `targetDates`.
  - `snapshots the menu item price on insert and update, and quantity 1`: check the `MealSelection` objects passed to `insertMany`/`update`.
  - `inserts a skip row with no menu item, quantity and price`
  - `returns findRichByEmployeeAndWindow(employee.id, windowId)`

- [ ] **Step 6: Run the tests to confirm they fail.** Run `npx jest src/core/meal-selections/application`. Expected: the new tests FAIL.

- [ ] **Step 7: Implement `replaceMineForWindow`.**
  - Inject `@Inject(I_TRANSACTION_RUNNER) private readonly _transactionRunner: ITransactionRunner`. `TransactionModule` provides it; check how `change-requests.module.ts` imports it, and mirror that in `meal-selections.module.ts` if needed.
  - Inside `run`, in this order:
    1. employee;
    2. `findOneInMyBusiness(windowId, identityId)`;
    3. `isActive`, else `SelectionWindowClosedException`;
    4. shape checks (`InvalidInputDataException`);
    5. `findWithMealsByMenuPeriods(window.menuPeriodIds)` → map by id. An unknown id or a wrong `day` gives `MenuOutdatedException`;
    6. the one-per-meal-type check (`InvalidInputDataException`);
    7. build `DesiredRow[]`;
    8. build `SavedRow[]` from `findAllByEmployeeAndWindow`, with `mealType` looked up in the same map, or null;
    9. `planReplacement`;
    10. apply it:
        - updates: `entity.update(menuItemId, 1, price)` then `repository.update`;
        - inserts: `MealSelection.create(employee.id, windowId, date, menuItemId ?? undefined, menuItemId ? 1 : undefined, price)` via `insertMany`;
        - deletes: `repository.delete(id)` for each.
  - Log one line with the counts. After `run`, return `findRichByEmployeeAndWindow`.
  - A request day with `skipped: false` and no items contributes no desired rows, so its saved rows are deleted.

- [ ] **Step 8: Run the tests to confirm they pass.** Run `npx jest src/core/meal-selections`. Expected: PASS, including the existing `create`/`update` tests.

- [ ] **Step 9: Commit.** Run `git commit -m "feat(server): replace an employee's window selections atomically"`.

---

### Task 4: PUT endpoint, disable old endpoints, migrate existing e2e

**Files:**
- Create: `apps/server/src/core/meal-selections/presentation/rest/dto/replace-my-selections.dto.ts`
- Modify: `apps/server/src/core/meal-selections/presentation/rest/meal-selections.controller.ts`
- Modify: `apps/server/test/e2e/ordering-cycle.e2e-spec.ts`, `apps/server/test/e2e/authorization.e2e-spec.ts`

**Interfaces:**
- Consumes: `replaceMineForWindow` (Task 3), `IReplaceMySelectionsForWindow` (Task 2), and `Disabled` from `src/shared/presentation/disabled.decorator`.
- Produces: `class ReplaceMySelectionsDayDto implements IReplaceMySelectionsDay` and `class ReplaceMySelectionsDto implements IReplaceMySelectionsForWindow`.

- [ ] **Step 1: Migrate the existing e2e tests to the new contract** (the tests come first):
  - `ordering-cycle.e2e-spec.ts`:
    - Add `put` to the `as()` helper.
    - "lets employees order…": Ana does PUT `[{DAY, false, [sarma.id]}]`, expecting 200, and takes `anaSelectionId` from the response row with `menuItemId === sarma.id`. Bob does PUT with sarma, then PUT `skipped: true`, expecting 200 both times.
    - Replace the "Employees can only change their own selections" PATCH check with: Ana's PUT does not change Bob's row. Bob's `GET my/window` still shows his skip.
    - "does not accept new orders after the deadline": Cara's PUT → 400.
  - `authorization.e2e-spec.ts`:
    - Add `'put'` to `Method`.
    - Change the "order in a B window" case to `put`, path `/meal-selections/my/window/${w.windowB.id}`, body `{ days: [{ date: w.date, skipped: false, menuItemIds: [w.itemB.id] }] }`, expected 404.

- [ ] **Step 2: Run the tests to confirm they fail.** Run `npm run test:e2e --workspace=apps/server -- ordering-cycle authorization meal-selection-confirm`. Expected: the PUT-based tests FAIL with 404.

- [ ] **Step 3: Add the DTOs, the endpoint and the decorators.**
  - **DTO:** `ReplaceMySelectionsDto` uses `@IsArray() @ValidateNested({ each: true }) @Type(() => ReplaceMySelectionsDayDto)` plus `@ApiProperty`. The day DTO uses `@IsDateString() date`, `@IsBoolean() skipped`, and `@IsArray() @IsString({ each: true }) menuItemIds`.
  - **Handler:**
    - `@Put('my/window/:windowId')`;
    - `@RequiredIdentityType(IdentityType.Employee)`, `@ApiBearerAuth()`;
    - `@ApiOperation({ summary: "Replace the current employee's selections for a window" })`;
    - `@ApiResponse` entries for 200 (`[MyMealSelectionResponseDto]`), 400, 404 and 409.
    - It returns `plainToInstance(MyMealSelectionResponseDto, result)`, like the GET.
  - **Disabled endpoints:** add `@Disabled` to the `create` and `update` handlers.

- [ ] **Step 4: Run the tests to confirm they pass.** Run the same e2e command. Expected: all PASS, including every test from Task 2.

- [ ] **Step 5: Run the full server suite and lint.** Run `npm run test --workspace=apps/server && npm run test:e2e --workspace=apps/server && npm run lint`. Expected: all green.

- [ ] **Step 6: Commit.** Run `git commit -m "feat(server): confirm meal selections with one PUT and disable per-selection endpoints"`.

---

### Task 5: Window edit locks

**Files:**
- Modify: `apps/server/src/core/meal-selection-windows/domain/meal-selection-window.entity.ts`
- Create: `apps/server/src/core/meal-selection-windows/domain/meal-selection-window.entity.spec.ts`
- Create: `apps/server/test/e2e/edit-locks.e2e-spec.ts` (window section)

**Interfaces:**
- Produces:
  - `MealSelectionWindow.hasStarted: boolean` (`now >= startTime`)
  - `MealSelectionWindow.isOpen: boolean` (`hasStarted && isActive`)
  - `update()` now throws `InvalidOperationException` for the locked changes below.

- [ ] **Step 1: Write the failing entity tests.** Build windows with `MealSelectionWindow.reconstitute(...)`.
  - `rejects changing endTime once the window has started`: `startTime` in the past, `endTime` in the future; `update(undefined, newEnd)` throws `InvalidOperationException`.
  - `rejects changing endTime after the deadline has passed`
  - `allows changing endTime before the window starts`
  - `rejects changing targetDates while open` and `rejects changing menuPeriodIds while open`
  - `allows changing targetDates and menuPeriodIds before the window starts`
  - `allows resending unchanged values while open`: the same `endTime` (a different `Date` instance with an equal time), the same dates in a different order, and the same period ids in a different order. None of them throw.
  - `allows toggling isLocked while open`

- [ ] **Step 2: Run the tests to confirm they fail.** Run `npx jest src/core/meal-selection-windows/domain`. Expected: the "rejects" tests FAIL.

- [ ] **Step 3: Implement the checks in `update()`, before any field is assigned.**
  - `endTime` is changed if it is given and `getTime()` differs, and that is rejected when `hasStarted`.
  - `targetDates` or `menuPeriodIds` are changed if given and different as sets, and that is rejected when `isOpen`.
  - The messages name the field, for example `'Cannot change the deadline once the window has opened'`.

- [ ] **Step 4: Run the tests to confirm they pass.** Expected: PASS.

- [ ] **Step 5: Write the window e2e tests** in `edit-locks.e2e-spec.ts`. A manager PATCHes `/api/meal-selection-windows/:id` on an open window:
  - `endTime` → 400;
  - `targetDates` → 400;
  - `menuPeriodIds` → 400;
  - `{ isLocked: true }` → 200;
  - on a window whose `startTime` is in the future, `targetDates` → 200.

  After each 400, read the row back with SQL and check it is unchanged.

- [ ] **Step 6: Run the e2e tests.** Run `npm run test:e2e --workspace=apps/server -- edit-locks`. Expected: PASS.

- [ ] **Step 7: Commit.** Run `git commit -m "feat(server): lock window deadline, dates and menus once a window is open"`.

---

### Task 6: Menu item edit locks

**Files:**
- Modify: `apps/server/src/core/menu-items/application/menu-items.service.ts` (`create`, `update`, `delete`)
- Test: the menu-items service spec. Create `menu-items.service.spec.ts` next to the service if none exists, mocking the constructor dependencies the way `meal-selections.service.spec.ts` does.
- Modify: `apps/server/test/e2e/edit-locks.e2e-spec.ts` (menu items section)

**Interfaces:**
- Consumes: `MealSelectionWindowsService.existsActiveByMenuPeriodId(menuPeriodId): Promise<boolean>` (existing; the same check the price lock uses).

- [ ] **Step 1: Write the failing unit tests.** Each one has `existsActiveByMenuPeriodId` resolve to `true`.
  - `rejects changing day while an active window uses the period`: throws `InvalidOperationException`, and `repository.update` is not called.
  - `rejects creating an item in a period an active window uses`: `repository.insert` is not called.
  - `rejects deleting an item from a period an active window uses`: `repository.delete` is not called.
  - `allows all three when no active window uses the period`

- [ ] **Step 2: Run the tests to confirm they fail.** Run `npx jest src/core/menu-items`. Expected: the "rejects" tests FAIL.

- [ ] **Step 3: Implement the locks.** Add a private `_assertNoActiveWindow(menuPeriodId: string, action: string): Promise<void>` that throws `InvalidOperationException`. Use it in:
  - `create`, after the permission check;
  - `update`, for `day`, and refactor the price check onto it too;
  - `delete`, after the permission check.

- [ ] **Step 4: Run the tests to confirm they pass.** Expected: PASS, along with any existing menu-items tests.

- [ ] **Step 5: Write the menu-item e2e tests** in `edit-locks.e2e-spec.ts`. A manager of a managed supplier, on a period used by an open window:
  - `PATCH /api/menu-items/:id { day }` → 400;
  - `POST /api/menu-items` → 400;
  - `DELETE /api/menu-items/:id` → 400;
  - the same calls on a period with no window succeed.

  Follow `menus.e2e-spec.ts` for the request bodies.

- [ ] **Step 6: Run the e2e tests, then the full server suite and lint.** Run `npm run test:e2e --workspace=apps/server && npm run test --workspace=apps/server && npm run lint`. Expected: all green. `menus.e2e-spec.ts` may create items on periods without windows; if a test there now fails because a window uses the period, the code is wrong, not the test. Investigate before changing anything.

- [ ] **Step 7: Commit.** Run `git commit -m "feat(server): lock menu item day, creation and deletion while a window is active"`.

---

### Task 7: Web request mapping, HTTP `put` and service method

**Files:**
- Create: `apps/web/src/features/meal-selections/presentation/pages/selection-flow.utils.ts`, `selection-flow.utils.test.ts`
- Modify: `apps/web/src/shared/infrastructure/http/http-client.ts`
- Modify: `apps/web/src/features/meal-selections/domain/meal-selection-service.interface.ts`, `.../infrastructure/meal-selection.service.ts`
- Modify: `apps/web/src/features/meal-selections/presentation/pages/types.ts`, `meal-selection-flow.page.tsx` (imports only)

**Interfaces:**
- Produces:
  - `HttpClient.put<TBody, TResponse>(url: string, body: TBody): Promise<TResponse>`, the same as `patch` but with `method: 'PUT'`.
  - `IMealSelectionService.replaceMineForWindow(windowId: string, body: IReplaceMySelectionsForWindow): Promise<IMyMealSelectionResponse[]>`, which calls `PUT /api/meal-selections/my/window/${windowId}`. Remove `create` and `update` from the interface and the implementation.
  - In `selection-flow.utils.ts`:
    - `export const TYPE_ORDER: MealType[]` and `export function buildItemsByType(...)` / `export function randomizeDay(itemsByType, random: () => number = Math.random)`, moved unchanged from the page except for the added `random` parameter;
    - `export function toReplaceSelectionsRequest(days: DaySelection[]): IReplaceMySelectionsForWindow`.
  - `DaySelection` loses `existingIds`.

- [ ] **Step 1: Write the failing tests** for `toReplaceSelectionsRequest`:
  - `maps a skipped day to skipped with no items`: `{date: D1, skipped: true, choices: {}}` → `{date: D1, skipped: true, menuItemIds: []}`
  - `maps chosen items in TYPE_ORDER`: choices `{Lunch: 'l', Soup: 's', Breakfast: 'b'}` → `menuItemIds: ['b', 's', 'l']`
  - `maps a day with nothing chosen to not skipped with no items`
  - `keeps one entry per day, in order`

- [ ] **Step 2: Run the tests to confirm they fail.** Run `npm run test --workspace=apps/web -- selection-flow.utils`. Expected: FAIL, with the module not found.

- [ ] **Step 3: Make the changes.**
  - Create the utils file, moving `TYPE_ORDER`, `buildItemsByType` and `randomizeDay` there.
  - Implement `toReplaceSelectionsRequest`.
  - Add `put`.
  - Update the service interface and implementation.
  - Drop `existingIds` from `DaySelection` and from the page's init effect.
  - Leave `handleConfirm` compiling for now: replace its body with a call to `mealSelectionService.replaceMineForWindow(windowId, toReplaceSelectionsRequest(daySelections))` inside the existing try/catch. Task 9 replaces this with the mutation hook.

- [ ] **Step 4: Run the tests and the type-check.** Run `npm run test --workspace=apps/web && npm run build --workspace=apps/web`. Expected: PASS, with no type errors.

- [ ] **Step 5: Commit.** Run `git commit -m "feat(web): send the whole selection wizard state in one request"`.

---

### Task 8: Randomize bug — confirm with a test, then fix

**Files:**
- Modify: `apps/web/src/features/meal-selections/presentation/pages/selection-flow.utils.ts` (+ test)
- Modify: `apps/web/src/features/meal-selections/presentation/pages/meal-selection-flow.page.tsx` (`handleRandomizeDay`, `handleRandomizeRemaining`)

**Interfaces:**
- Produces, at first faithful to the current page code: `export function randomizeRange(days: DaySelection[], targetDates: string[], menuItems: IGetCurrentMealSelectionWindowResponse['menuItems'], from: number, to: number, random?: () => number): DaySelection[]`. It looks up `targetDates[i]`, exactly as the page does today.
- After the fix: `randomizeRange(days, menuItems, from, to, random?)`, which uses `days[i].date`.

- [ ] **Step 1: Extract `randomizeRange` keeping today's behaviour,** and point both page handlers at it. `handleRandomizeDay(i)` calls `randomizeRange(prev, targetDates, items, i, i + 1)`; `handleRandomizeRemaining` calls it with `(step, totalDays)`.

- [ ] **Step 2: Write the test that reproduces the bug.**
  - `randomizes a day from its own menu when an earlier target date has no menu`:
    - `targetDates = ['2027-03-01', '2027-03-02', '2027-03-03']`;
    - the menu items are Lunch `'mon'` on the 1st and Lunch `'wed'` on the 3rd, with nothing on the 2nd;
    - `days` are the active dates `[03-01, 03-03]`;
    - call `randomizeRange(days, targetDates, items, 1, 2, () => 0)`.
  - Expect `result[1].choices[MealType.Lunch]` toBe `'wed'`, and `result[1].skipped` toBe `false`.

- [ ] **Step 3: Run the test to confirm the bug.** Run `npm run test --workspace=apps/web -- selection-flow.utils`. Expected: FAIL. It gets `undefined` instead of `'wed'`, because the 2nd has no items. **Report this result to the user as confirmation that the bug is real.** If it passes, stop and report that the bug did not reproduce.

- [ ] **Step 4: Fix it.** Drop the `targetDates` parameter and use `days[i].date`. Update the test call and both page handlers.

- [ ] **Step 5: Run the tests to confirm they pass.** Expected: PASS.

- [ ] **Step 6: Commit.** Run `git commit -m "fix(web): randomize each wizard day from its own menu"`.

---

### Task 9: Wizard confirm through a mutation, with 409/400 handling

**Files:**
- Create: `apps/web/src/features/meal-selections/application/use-replace-my-selections.hook.ts`
- Modify: `apps/web/src/features/meal-selections/presentation/pages/meal-selection-flow.page.tsx`
- Modify: `apps/web/src/i18n/en/meals.json`, `apps/web/src/i18n/sr/meals.json`

**Interfaces:**
- Consumes: `replaceMineForWindow` (Task 7), `HttpError` (`status`) from `@/shared/infrastructure/http/http-error`.
- Produces: `useReplaceMySelections(windowId: string | undefined)`, which returns the `useMutation` result. Its `mutationFn` is `(body: IReplaceMySelectionsForWindow) => mealSelectionService.replaceMineForWindow(windowId!, body)`. `onSuccess` invalidates `['meal-selections','my',windowId]` and `['meal-selection-windows','relevant']`.

- [ ] **Step 1: Add the translation keys** under `selectionFlow` in both locales.
  - **en:**
    - `"menuChanged": "The menu has changed since you started. Please make your selections again."`
    - `"windowClosed": "The selection window has closed. Your selections were not saved."`
  - **sr:** translate these to match the style of the existing `sr` strings.

- [ ] **Step 2: Implement the hook,** following `use-bulk-update-change-requests.hook.ts`.

- [ ] **Step 3: Rewire the page.**
  - **State and confirm:**
    - Remove the `isSubmitting` state and use `mutation.isPending`.
    - Add `const [resetCount, setResetCount] = useState(0)`, and add `resetCount` to the init effect's deps.
    - `handleConfirm` calls `mutation.mutate(toReplaceSelectionsRequest(daySelections), { onSuccess: () => navigate('/employee'), onError })`.
  - **`onError`:**
    - `HttpError` with status 409:
      1. Set the notice to `t('selectionFlow.menuChanged')`.
      2. `await Promise.all([refetchWindow(), refetchMySelections()])`. Use the `refetch` returned by both `useQuery` calls; expose `refetch` from `useMySelectionsForWindow` if it isn't already.
      3. Then run `initialized.current = false; setResetCount(c => c + 1); setStep(0)`.
    - Status 400: `const r = await refetchWindow()`. If `r.isError`, or `r.data?.id !== windowId`, or `new Date(r.data.endTime) < new Date()`, set the notice to `t('selectionFlow.windowClosed')`. Otherwise set it to `t('selectionFlow.saveError')`.
    - Any other error: `t('selectionFlow.saveError')`.
  - **Showing the notice:** render it above the steps (not only on the summary), so it stays visible on step 0 after a reset. Use the same styling as the current `submitError`.
  - **Clearing the notice:** clear it on the next successful confirm, or when the user picks a meal.

- [ ] **Step 4: Type-check, test and lint.** Run `npm run build --workspace=apps/web && npm run test --workspace=apps/web && npm run lint`. Expected: green.

- [ ] **Step 5: Commit.** Run `git commit -m "feat(web): confirm the selection wizard atomically and recover from menu changes"`.

---

### Task 10: Whole-branch verification and manual check

- [ ] **Step 1: Run the full automated suite.** Run `npm run build && npm run test && npm run test:e2e && npm run lint`. Expected: everything green. Paste the summary lines of the output into the report.

- [ ] **Step 2: Manually check the app.** Run `npm run start:dev`, seed a manager and open a window. As an employee in the browser:
  1. Complete the wizard and confirm. Check the network tab: exactly one `PUT`, with a 200 response.
  2. Re-enter the wizard, untick a meal, skip a day and confirm. The selections page and the manager's daily overview show no leftovers.
  3. **Menu changed:**
     1. Start the wizard.
     2. In another tab, as the manager, lock the window, edit a menu item's day (now allowed, because the window is locked), and unlock it again.
     3. Confirm in the employee tab.

     Expected: the "menu changed" message appears, the wizard is back at step 1, and it shows the new menu.
  4. **Window closed:** start the wizard, lock the window as the manager, and confirm → the "window closed" message appears, and nothing is saved.
  5. **Randomize:** with a window whose middle target date has no menu, "Randomize day" on the last day picks that day's items.

- [ ] **Step 3: Report.** Report anything that could not be checked, and why.
