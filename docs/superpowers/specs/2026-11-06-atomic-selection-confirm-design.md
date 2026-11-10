# Atomic Meal Selection Confirm Design

**Date:** 2026-11-06
**Scope:** `MealSelectionsService`, `MealSelectionsController`, shared meal-selection interfaces, web `meal-selection-flow.page.tsx` and `MealSelectionService`, plus edit locks in `MealSelectionWindowsService` and `MenuItemsService`

## Problem

When an employee confirms the selection wizard, the web app fires one request per selection: `Promise.all` across days, with sequential `POST /meal-selections` or `PATCH /meal-selections/:id` within a day (`meal-selection-flow.page.tsx` `handleConfirm`). There is no transaction and no rollback. This causes:

1. **Partial saves.** If one request fails, the ones that already succeeded stay saved. The user sees one generic error.
2. **Duplicates on retry.** `existingIds` is captured once on init (guarded by the `initialized` ref). A retry after a partial failure POSTs the already-created rows again. Nothing in the server or the DB dedupes.
3. **Leftover rows.** Confirm only creates and updates; there is no delete endpoint.
   - Unticking an already-saved meal leaves it saved.
   - Skipping a day that had several meals nulls only the first record (`Object.values(day.existingIds)[0]`). The other meal rows stay.
   - Un-skipping a day leaves the old skip row, which is not tracked in `existingIds`, next to the new meal rows.

   The daily overview treats any meal row as "ordered", so these leftovers show up to the manager.
4. **Missing server checks.** Nothing checks that a menu item's `day` equals the selection date, or that there is at most one meal per meal type per day.

The wizard covers exactly one selection window, so its confirm should be one atomic, idempotent operation.

## Goals

- One request per confirm. It carries the employee's full desired state for the window and runs in a single transaction on the server: either all of it is saved or none of it.
- Idempotent: sending the same request twice leaves exactly the same rows. After a confirm, the saved selections for the window match the request exactly, with no duplicates and no leftovers.
- If the menu no longer matches what the wizard showed, the user sees a clear message and the wizard restarts from step one with fresh data. With the edit locks below this should be rare, but it must be handled cleanly.
- Lock the edits that would let a confirm conflict with the menu or with change requests while a window is open (see "Edit locks").
- Write the behaviour down as tests **before** the refactor, so the refactor can be checked against them.
- Fix the randomize bug (see "Randomize bug"), with a test that confirms it first.

## Non-goals

- Rejecting orders before the window's `startTime`. Out of scope.
- Changing quantities. The wizard keeps sending quantity 1.
- Emitting or listening to meal-selection domain events. They are not emitted today, and that stays as is.
- Fixing the wrong event name in `MealSelectionCreatedEvent`.

## Anti-goals

- Deleting and re-inserting all rows on every confirm. Unchanged selections must keep their `id` and price snapshot, because change requests reference selections by id (`ordering-cycle.e2e-spec.ts`, "applies a change request…").
- Saving anything when any part of the request is invalid.

---

## API

### `PUT /api/meal-selections/my/window/:windowId`

Employee identity only, the same guard as the existing `POST`. PUT fits because the request replaces the whole collection "my selections in this window", and PUT is idempotent by definition.

**Request body** (new shared interface `IReplaceMySelectionsForWindow`):

```ts
{
  days: Array<{
    date: string;          // ISO date; must be one of the window's targetDates
    skipped: boolean;
    menuItemIds: string[]; // must be empty when skipped
  }>;
}
```

- `days` may cover only some of the window's target dates. A date that is **not** in the request has all its rows for this employee and window deleted, meaning "no decision". The wizard always sends every active date.
- Duplicate dates in one request mean the request is invalid (400).
- Per day: `skipped: true` with a non-empty `menuItemIds` is invalid (400). `skipped: false` with an empty `menuItemIds` means "no decision" for that day, so its rows are deleted.
- Meal type is not sent. The server derives it from the menu item. Two items of the same meal type on one day are invalid (400).

**Response:** `200` with the employee's selections for the window after the save, in the same shape as `GET /meal-selections/my/window/:windowId` (`IMyMealSelectionResponse[]`).

REST DTO: class-validator with `@IsArray`, `@ValidateNested({ each: true })`, `@Type`, `@IsDateString`, `@IsBoolean`, `@IsString({ each: true })`, following `bulk-update-change-request-status.dto.ts`. Swagger decorators go on the handler.

### Errors

| Situation | Exception | HTTP |
|---|---|---|
| Window not in employee's business / unknown | `EntityInstanceNotFoundException` | 404 |
| Window closed (past `endTime`) or locked | new `SelectionWindowClosedException extends InvalidOperationException` | 400 |
| Malformed request (duplicate date, skipped with items, two items of one meal type, date not in `targetDates`) | `InvalidInputDataException` / validation pipe | 400 |
| A menu item is unknown, not in the window's menu periods, or its `day` ≠ the request date | new `MenuOutdatedException extends OutdatedStateException` | 409 |

**Exception design.** Domain exceptions carry no HTTP concerns: no status, no error code. The exception's type is its identity, and only `DomainExceptionFilter` translates it to HTTP.

- **New shared base** `OutdatedStateException extends DomainException` in `shared/domain/exceptions`: the request was built from data that has since changed. The filter maps it to **409 Conflict**.
- **Feature exceptions** live in their own module's domain layer and extend a shared base:
  - `MenuOutdatedException extends OutdatedStateException` in `core/meal-selections/domain/exceptions/`.
  - `SelectionWindowClosedException extends InvalidOperationException` in `core/meal-selection-windows/domain/exceptions/`.
- **Filter fix (required).** `DomainExceptionFilter.getStatus` matches `exception.constructor` exactly today, so a subclass falls through to 500. Change it to `instanceof` checks, most specific first, so feature exceptions inherit their base's status. The shared filter never references feature exceptions. Add a unit test for the filter covering a subclass of each base.
- **No error codes in the response body.** The web tells cases apart by status code plus the window's state (see "Web behaviour"). If finer distinctions are needed later, a stable error identifier can be added in the presentation layer, without touching the domain.

A date that is not in `targetDates` is treated as a malformed request (400) rather than "menu outdated", because the edit locks below stop target dates from changing while the window is open. (My call.)

### Existing endpoints

`POST /meal-selections` and `PATCH /meal-selections/:id` get the existing `@Disabled` decorator (`shared/presentation/disabled.decorator.ts`), which makes them return 404. The handlers and service methods stay. The web `create` and `update` service methods and the shared `ICreateMealSelection` and `IUpdateMealSelection` types become unused. Remove them from the web service and interface; keep the shared types, since the disabled handlers still reference them.

---

## Server behaviour

New method `MealSelectionsService.replaceMineForWindow(identityId, windowId, dto)`. Everything below runs inside `ITransactionRunner.run(...)`; the repositories join the transaction through `TransactionContext` automatically.

1. **Load and authorize.**
   - Resolve the employee (404 if missing).
   - Load the window with `findOneInMyBusiness` (404).
   - Require `window.isActive`, else `SelectionWindowClosedException`.
2. **Validate the request shape:** duplicate dates, skipped with items, and dates outside `targetDates`.
3. **Load all referenced menu items in one query** (`findBulkByIds` or equivalent).
   - Any id that is missing, outside `window.menuPeriodIds`, or whose `day` ≠ the request date → `MenuOutdatedException`.
   - Then check the one-item-per-meal-type rule per day, using `meal.type`.
4. **Compute the desired rows** per date: either one skip row (`menuItemId` undefined) or one row per menu item.
5. **Diff against the existing rows** for (employee, window):
   - A row whose `(date, menuItemId)` matches a desired row (a skip matches a skip) is left untouched.
   - Otherwise, an existing row on the same date with the same meal type as a desired row is updated in place: new `menuItemId`, new price snapshot, quantity 1. This keeps the id, which change requests use.
   - Remaining desired rows are inserted with a price snapshot from the menu item and quantity 1.
   - Remaining existing rows are deleted. This also covers stray duplicates from the old bug.

   Whether a skip row becomes a meal row by update or by delete+insert is the builder's call. Skip rows are not referenced by change requests.
6. Return the selections in the "my selections" shape. Reuse whatever backs `GET my/window/:windowId`.

Repository additions, if missing: find all selections by (employee, window), and delete many by ids. Use the base `TypeOrmRepository` helpers where they exist (`insertMany`, `delete`).

No DB unique constraint is added. The service guarantees the invariant, and adding a constraint would require cleaning up existing duplicates first. That can be a follow-up.

---

## Web behaviour

- **`IMealSelectionService`:** add `replaceMineForWindow(windowId, body)`; remove `create` and `update`.
- **`http-client`:** add a `put` method. It has `get`, `post`, `patch` and `delete` today.
- **`HttpError`:** already exposes `status`, which is all the confirm needs.
- **Mapping function:** extract a pure function `toReplaceSelectionsRequest(daySelections)` (for example in `meal-selections/presentation/pages/selection-flow.utils.ts`) that turns `DaySelection[]` into the request body. `existingIds` is no longer needed for confirm. Remove it from `DaySelection` if nothing else uses it.
- **Confirm:** use a `useMutation` hook (`application/use-replace-my-selections.hook.ts`), following `use-bulk-update-change-requests.hook.ts`.
  - **On success:** invalidate `['meal-selections','my',windowId]` and `['meal-selection-windows','relevant']`, then navigate to `/employee`. This is unchanged.
  - **409 (menu outdated):** show a clear translated message, for example "The menu has changed since you started. Please make your selections again." Then:
    - refetch the window and my-selections queries;
    - reset `initialized`, so the state is rebuilt from the fresh data;
    - go to step 0.

    The message must stay visible after the reset; showing it at the top of step 0 is fine.
  - **400:** refetch the window. If it is no longer open, show a translated "the selection window has closed" message and stay on the summary step. Otherwise show the generic save error.
  - **Anything else:** the existing `selectionFlow.saveError` message. Retrying is safe because the request is idempotent.
- Add the new translation keys to every locale file that has `selectionFlow.saveError`.

---

## Edit locks

Today only a menu item's price is locked while a window is active (`menu-items.service.ts`, `existsActiveByMenuPeriodId`). The following are added:

**Window (`MealSelectionWindowsService.update`)**
- Once the window has opened (`startTime` ≤ now), changing `endTime` is rejected with `InvalidOperationException`. This includes after the deadline has passed. It is what stops a window from being reopened after change requests exist, and a confirm deleting or rewriting a selection that a change request points to (the FK `change_request.meal_selection_id` has no `ON DELETE`).
- While the window is active (`isActive`), changing `targetDates` or `menuPeriodIds` is rejected with `InvalidOperationException`.
- Locking and unlocking (`isLocked`) and the notification flags are unaffected.

**Menu items (`MenuItemsService`)**
- While an active window references the item's menu period, the following are rejected with `InvalidOperationException`, using the same `existsActiveByMenuPeriodId` check as price:
  - changing `day`;
  - creating an item;
  - deleting an item.

Each lock gets a unit test and one e2e test: a manager request rejected with 400, with nothing changed.

---

## Randomize bug

`handleRandomizeDay` and `handleRandomizeRemaining` look up the date with `windowData.targetDates[i]`, but steps and `daySelections` are indexed by `activeDates`, the target dates that have at least one menu item. When a target date with no menu comes before the current step, randomize uses the wrong day's menu. It may pick items from another day, or nothing.

Example: targetDates `[Mon, Tue, Wed]`, where Tue has no menu, gives activeDates `[Mon, Wed]`. Randomizing step 1 (Wed) uses Tue's menu, which is empty.

**Process:**
1. Extract the randomize logic into a pure function that takes the active dates and the menu items, together with `buildItemsByType` and `randomizeDay`.
2. Write a Vitest test with the example above that fails, to confirm the bug.
3. Fix it by indexing `activeDates`, or `daySelections[i].date`.

---

## Tests (written first)

The order matters: the new server e2e tests are written against the new endpoint and drive the implementation. The "current behaviour" that must not break is what an employee ends up with saved, not the old request pattern.

### Server e2e: new `apps/server/test/e2e/meal-selection-confirm.e2e-spec.ts`

Each test confirms through `PUT` and then asserts on `GET /meal-selections/my/window/:windowId`.

- A fresh confirm with meals on several days and a skipped day saves exactly those.
- Sending the same body twice gives the same rows with the same ids.
- Changing one meal keeps the row's id and updates the meal and price.
- Unticking a saved meal deletes it.
- Skipping a day that had two meals leaves exactly one skip row for that day.
- Un-skipping a day removes the skip row and saves the meals.
- Leaving a date out removes its rows.
- A menu item for the wrong day, or from a period not in the window, returns 409, and nothing changes. Use a request that also contains valid changes to prove atomicity.
- A closed window and a locked window each return 400, and nothing changes.
- Malformed requests return 400 and nothing changes: duplicate date, skipped with items, two items of one meal type, date not in the window.
- Another business's window returns 404.
- Another employee's rows are unaffected by my confirm.
- The old `POST /meal-selections` and `PATCH /meal-selections/:id` return 404.

**Existing e2e to migrate:**
- `ordering-cycle.e2e-spec.ts` (order, change, skip, late order). It uses POST and PATCH, and later uses the created selection id for a change request.
- `authorization.e2e-spec.ts:564` (POST into another business's window).

Rewrite these to use PUT, taking ids from the response. Keep what they prove.

### Server unit: `meal-selections.service.spec.ts`

Validation ordering and the diff decisions (keep, update, insert, delete), with mocked repositories. Check that everything runs inside `transactionRunner.run`. Price snapshot on update and insert.

### Server integration (optional, builder's call)

Rollback: a failure mid-write leaves the DB unchanged. This is useful if the e2e tests can't force a mid-write failure.

### Web: Vitest

- `toReplaceSelectionsRequest` covers a skipped day, a day with meals, a day with nothing chosen, and choices for several meal types.
- The randomize bug test, described above.
- `DomainExceptionFilter`, server-side unit test: subclasses of each base map to their base's status.

There are no React component tests in the web app today. Testing the wizard's reaction to a 409 at component level is not required. Check it manually in the running app.

---

## Open problems (not solved here)

- **Reopening a window after its deadline.** The deadline is locked for now (see "Edit locks"). Later, extending a deadline past the current time should turn the window's approved change requests back into meal selections and delete those change requests, so employees can keep editing a consistent state. This needs its own design.
- **Manager edits vs existing selections.** No mechanism decides what happens to employees' saved selections when a window's dates or menu periods, or a period's menu items, change. Today the edit locks stop this while a window is open. Before a window opens there are no selections. After it closes, change requests take over. If any of these locks is ever relaxed, this needs a design: whether to invalidate selections, notify employees, or migrate selections. Until then, the confirm handles a mismatch only through `MenuOutdatedException` (409) and a wizard restart.

---

## Left to the builder

- Exact file and method names beyond those given here.
- Whether a skip row becomes a meal row by update or by delete+insert.
- How to structure the diff (a domain service or private service methods), keeping the layer rules.
- Whether to add the optional integration rollback test.
