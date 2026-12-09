# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Repository layout

Монорепо из трёх приложений + общая инфраструктура:

- `alfy-bot/` — NestJS-бэкенд (порт 3002): REST API под `/api`, Swagger на `/api/docs`, Telegram-бот (telegraf), TypeORM + SQLite (`data/database.sqlite`, `synchronize: true`), JWT + API-token auth (`JwtOrApiTokenGuard`), web-push.
- `alfy-bot-frontend/` — Vue 3 + Vite + TS + Tailwind v4 + Pinia + vue-router. PWA (`vite-plugin-pwa`, кастомный `sw.ts`). Запускается как обычный SPA и как Telegram WebApp.
- `alfy-mcp/` — MCP-сервер (порт 3003, ESM, Node 22+): тонкая обёртка над REST `alfy-bot` для Claude Desktop/Code и удалённых MCP-клиентов. Транспорты: stdio + Streamable HTTP (endpoint `/mcp`). Auth — API-токены, выдаваемые в настройках веб-приложения или ботом (`/mcp_token <name>`). Не ходит в БД напрямую.
- `docker-compose.yml` + `Caddyfile` — прод: Caddy на 80/443 раздаёт `tracker.rocketup.tech`, проксирует `/api/*` на backend, `/mcp` + `/mcp/*` на alfy-mcp, остальное на frontend (nginx).
- `scripts/tunnels.sh` — Cloudflare Quick Tunnels для dev (см. README).

Все три деплоятся независимо в Docker-реестр (`REGISTRY_URL` в `.env`).

# Commands

## Backend (`alfy-bot/`)

```bash
npm run start:dev           # nest start --watch (порт 3002)
npm run build               # nest build → dist/
npm run lint                # eslint --fix
npm run test                # jest (все *.spec.ts)
npm run test:watch
npm run test:cov
npm run test:e2e            # jest --config ./test/jest-e2e.json
npx jest path/to/file.spec.ts                   # один файл
npx jest -t "имя теста"                          # один тест по имени
```

Jest сконфигурирован в `package.json` (`rootDir: src`, `testRegex: .*\.spec\.ts$`, `ts-jest`).

## Frontend (`alfy-bot-frontend/`)

```bash
npm run dev                 # vite (порт 5173)
npm run build               # vue-tsc -b && vite build
npm run lint                # eslint .
npm run test                # vitest (watch)
npm run test:run            # vitest run (CI)
npx vitest run path/to/file.spec.ts             # один файл
npx vitest -t "имя теста"                        # один тест
npx vue-tsc --noEmit -p tsconfig.app.json       # тип-чек без билда
```

Тесты лежат в `alfy-bot-frontend/tests/` (зеркалят структуру `src/`), env — `happy-dom`, MSW для моков сети.

## MCP server (`alfy-mcp/`)

```bash
npm run dev:stdio           # tsx src/cli.ts --stdio (для Claude Desktop/Code)
npm run dev:http            # tsx src/cli.ts --http (порт 3003, endpoint /mcp)
npm run build               # tsc → dist/
npm run test                # vitest run
npm run lint                # eslint .
```

ESM-пакет, Node 22+. SDK — `@modelcontextprotocol/sdk` (`McpServer` + `StreamableHTTPServerTransport`). Auth — API-токены из настроек профиля или Telegram-команды `/mcp_token <name>`, хранятся как bcrypt-хеш + 10-char prefix-index в БД (`api_token` entity). В настройках токен показывается только при выдаче, затем доступен только его префикс; отзыв прекращает доступ. Управление токенами через `/api/auth/api-tokens` доступно только с JWT, не с API-токеном. Для HTTP-клиентов адрес в production — `https://tracker.rocketup.tech/mcp`, локально — `http://localhost:3003/mcp`; `VITE_MCP_URL` задаёт адрес в инструкции фронта, без неё используется `/mcp` текущего origin. Tools — тонкая обёртка над REST `alfy-bot` (1 HTTP-вызов на tool, кроме `get_progress` — 3 параллельных). См. `alfy-mcp/README.md` для подключения из клиентов.

**MCP-планирование спринтов.** `tools/sprints.ts` регистрируется в общем `createServer` для обоих транспортов. Контроллеры спринтов и групп используют `JwtOrApiTokenGuard`, иначе MCP API-токен получает 401. `move_story_to_sprint` вызывает атомарный серверный перенос; не заменять его циклом обновления задач. `complete_sprint` требует явный `moveTo`, `delete_sprint` — `confirm: true`. У задач доступны `groupId`/`sprintId` и фильтр `sprint_id`; создание без `sprintId` наследует спринт истории. Контракты проверяются через реальный MCP SDK в `alfy-mcp/tests/tools/sprints.spec.ts` и HTTP-тест API-токена в `alfy-bot/test/story-sprint.e2e-spec.ts`.

## Dev (Telegram WebApp через публичные URL)

```bash
./scripts/tunnels.sh        # cloudflared, обновляет alfy-bot/.env (WEBAPP_URL) и alfy-bot-frontend/.env (VITE_API_URL)
```

Перед запуском должны быть подняты vite (5173) и nest (3002). После — перезапустить бот и фронт.

# Backend architecture (Clean Architecture per module)

Каждый бизнес-модуль в `alfy-bot/src/modules/<name>/` следует трёхслойной структуре:

- `domain/` — порты (абстрактные классы как DI-токены: `*Port`), чистые утилиты без зависимостей фреймворка. Пример: `task/domain/task-repository.port.ts`, `task/domain/recurrence.utils.ts`.
- `infrastructure/` — реализации портов (TypeORM-репозитории, адаптеры внешних сервисов, schedulers). Пример: `task/infrastructure/typeorm-task.repository.ts`, `composite-notification.adapter.ts`.
- `application/` или модульные сервисы (`task.service.ts`) — оркестрация, зависят только от портов.
- `dto/` — class-validator DTO для контроллеров.
- Корень модуля: `*.controller.ts`, `*.module.ts`, `*.service.ts`.

Биндинги портов делаются в `*.module.ts` через `{ provide: SomePort, useClass: SomeAdapter }` — см. [alfy-bot/src/modules/task/task.module.ts](alfy-bot/src/modules/task/task.module.ts). Сервисы запрашивают `*Port` в конструкторе, а не конкретные классы.

Сущности TypeORM собраны в `alfy-bot/src/shared/entities/` (один общий barrel `index.ts`) и регистрируются разом в `app.module.ts`. Миграции данных — отдельные `*MigrationService` в `shared/database/`, подключаются как providers в `AppModule`.

`shared/` — кросс-модульный код (entities, validators, services, утилиты). `SharedModule` экспортирует общие провайдеры.

Глобально включены: `ValidationPipe({ whitelist: true, transform: true })`, префикс `/api`, CORS только для `localhost`, Swagger Bearer auth.

**Route-коллизии под общим префиксом.** Несколько контроллеров могут делить один префикс (например `@Controller('goals')` в `GoalModule` и в `ReportModule`). Тогда `@Get(':id')` одного контроллера перехватывает одиночный литерал (`goals/report-queue`) другого, и `ParseIntPipe` отдаёт 400. Порядок матчинга = import-порядку модулей в `AppModule` — полагаться на него хрупко. Express 5 / path-to-regexp v8 **не поддерживают** inline-regex `:id(\d+)` (приложение не стартует). Решение: давать литеральным маршрутам **многосегментный** путь, который одиночный `:id` не может захватить (`goals/reports/queue`, не `goals/report-queue`). Регрессия — `alfy-bot/test/web-goal-reports-routing.e2e-spec.ts`.

**Env для e2e ставится в `setupFiles`, не в хелпере.** `AppModule` решает, поднимать ли Telegraf, на этапе **импорта модуля** (`const telegramImports = isTelegramEnabled()`). Любой `process.env.ENABLE_TELEGRAM = 'false'` внутри `createTestApp()` опаздывает: `import { AppModule }` в шапке спеки уже отработал, бот стартует и валит весь suite с `401: Bot Token is required`. Поэтому переменные живут в `alfy-bot/test/setup-e2e-env.ts`, подключённом через `setupFiles` в `test/jest-e2e.json`. Не переносить их обратно в хелпер.

**Триггеры SQLite и `synchronize`.** Часть правил CHECK-ом невыразима: SQLite запрещает подзапросы в CHECK, поэтому «родитель обязан быть эпиком» (`board_groups`) и «группа задачи — из её проекта» (`tasks`) сделаны триггерами с `RAISE(ABORT, ...)`. `synchronize` их не знает, а при изменении схемы SQLite-таблица пересобирается (temporary → copy → drop → rename). Триггер на `tasks` читает `board_groups`, и на rename SQLite его перепроверяет — живой триггер **роняет старт** (`no such table: main.board_groups`). Поэтому `DataSource` поднимается через `initializeWithSchemaSync` (`shared/database/create-data-source.ts`): БД открывается без `synchronize`, `dropBoardGroupTriggers` снимает триггеры, затем `synchronize()`; на `OnApplicationBootstrap` их заново ставит `board-group-constraints.service.ts`. Триггеры структуры перечислены в `BOARD_GROUP_TRIGGER_NAMES`, история спринтов — в `SPRINT_HISTORY_TRIGGER_NAMES`; `dropBoardGroupTriggers` снимает оба набора перед синхронизацией. Новый триггер должен входить в один из снимаемых наборов. В тестах пересборку таблицы эмулируй так же, как TypeORM (`foreign_keys = OFF`, temporary → drop → rename): `ALTER TABLE x RENAME TO x_old` молча переписывает тела чужих триггеров на `x_old`, и тест проходит по неверной причине.

**Мокающие спеки не видят ограничений схемы.** `*.service.spec.ts` мокают репозитории, поэтому `NOT NULL`, CHECK и триггеры там не проверяются в принципе: сервис, забывший проставить `userId`, проходит все юнит-тесты и падает с 500 на живом API. Для сущностей с ограничениями нужен e2e на реальной схеме — образец `alfy-bot/test/board-groups.e2e-spec.ts`.

**Список сущностей в `test/helpers/test-app.ts` поддерживается руками.** Он уже дважды расходился с `app.module.ts`, и каждый раз весь e2e-набор падал с `Entity metadata for X was not found` — молча, потому что `npm test` e2e не запускает. Добавил сущность в `app.module.ts` — добавь и туда, и прогони `npm run test:e2e`.

**Эндпоинты, возвращающие `UpdateTaskResponse`.** `PATCH /tasks/:id` и `PATCH /tasks/:id/pomodoro` отдают не задачу, а обёртку `{ task, nextInstance?, deletedInstanceId? }` — из-за повторяющихся задач, где завершение порождает следующий инстанс. Потребители должны читать `body.task`, а не `body`. На фронте разбор один — `applyUpdateResponse` в `features/tasks/model/task-store.ts`.

**SSE `tasks.changed` — живое обновление списка задач.** Хаб `UserEventsPort` (in-memory, один процесс бэка) отдаёт события в `GET /api/events`. `tasks.changed` шлёт `TasksChangedInterceptor` после каждого успешного не-GET запроса контроллеров `TaskController`, `TaskDependencyController`, `ProjectTaskController`, а также ночной `OverdueRecurringService`. Новый путь изменения задач (контроллер или фоновая джоба) обязан слать это событие, иначе изменения из MCP/крона не дойдут до открытого фронта. Фронт держит одно SSE-подключение в `views/TasksLayout.vue` и перечитывает задачи через `taskStore.refreshTasks()` с debounce; события, вызванные этой же вкладкой, пропускаются по `X-Client-Id` (`api/client-id.ts`) ↔ `data.originClientId`.

**`Task.isOverdue` — это «заморожена», а не «просрочена по дате».** Флаг ставит ночная джоба только повторяющимся задачам с `onMissed: 'freeze'`: инстанс помечается `isOverdue=true`, теряет `recurrence` и становится **иммутабельным** — `task.service.ts` кидает `BadRequestException` на любой PATCH, доступно только удаление. Обычная разовая задача со вчерашним `dueDate` имеет `isOverdue=false` и спокойно редактируется. Поэтому «просроченные» в UI-смысле — это `!completed && dueDate < начало сегодня`, и вычислять их через `isOverdue` нельзя. Единственный источник этого предиката на фронте — `features/tasks/lib/today.ts` (`splitTodayBuckets`), см. `docs/tasks/overdue-recurring-tasks.md`.

# Frontend architecture (FSD-like)

`alfy-bot-frontend/src/` устроен как feature-sliced:

- `features/<name>/{api,lib,model,ui}/` — самодостаточные фичи: `tasks`, `calendar`, `projects`, `task-timer`, `goals`. `model/` обычно содержит Pinia-стор и типы (для `goals` — composable state-машины создания), `lib/` — чистые утилиты, `ui/` — Vue-компоненты, `api/` — HTTP-клиенты для бэка.
- `components/ui/` — shadcn-vue примитивы (см. ниже).
- `components/` (корень) — общие layout/виджеты (`AppLayout`, `AppHeader`, `AppSidebar`, чарты).
- `views/` — страницы, подключённые в `router/index.ts`.
- `stores/` — глобальные Pinia-сторы (`user-store`, `question-types-store`).
- `api/` — общий HTTP-клиент: `api/client.ts` (axios инстанс с JWT-интерцептором и редиректом на `/login` по 401), `api/auth.ts`, `api/tokenStorage.ts`.
- `composables/` — реюзабельные composables (`useCooldown`, `usePushSubscription`, `useNow`, ...).
- `mocks/` — MSW-моки для тестов.
- `sw.ts` — кастомный service worker (workbox).

**Справочник типов вопросов — единый источник на бэке.** Лейблы/example/`options` типов вопросов (`text`/`rating`/`emoji_rating`/`yes_no`/`number`/`time_spent`/`photo`) живут ТОЛЬКО в `alfy-bot/src/shared/types/question-types.ts` (`QUESTION_TYPES`). Бот читает импортом, веб — по `GET /api/question-types` (отдельный `@Controller('question-types')`) через `stores/question-types-store.ts` (грузится в router guard на входе в авторизованную часть, идемпотентно). НЕ воссоздавать хардкод-копию на фронте — это рассинхронизирует бота и веб. answer-format-логика (emoji_rating→1-based индекс, yes_no→`yes`/`no`) — отдельно в `features/goals/lib/answer-format.ts`, это логика, не данные.

Авторизация: при старте `main.ts` пробует `authorize()` если есть `Telegram.WebApp.initData` или dev-флаг `VITE_DEV_TELEGRAM_ID`. Router guard в `router/index.ts` редиректит на `/login` любой не-public маршрут при отсутствии токена. Public-маршруты помечены `meta: { public: true }`.

**Секционный блок сайдбара — один компонент на секцию.** `sectionExtraRegistry` в `components/AppLayout.vue` отображает `meta.sectionNav` в **ровно один** компонент (`tasks` → `TasksSidebarSection.vue`). Чтобы добавить в сайдбар ещё один блок, композиция делается внутри секционного компонента, а не расширением реестра до массива. `AppSidebar.vue` рендерит **и `SidebarNav`, и слот `section-extra` дважды** — в десктопном `<aside>` и в мобильной панели внутри `<Teleport>`; оба живут в DOM одновременно, поэтому эти компоненты монтируются по два раза, и всё, что они заводят (интервалы, подписки), существует в двух экземплярах.

**Счётчик пункта сайдбара — тунк, а не число.** `NavLink.count` имеет тип `(now: Date) => number`, потому что массивы ссылок (`router/*-nav.ts`) собираются на уровне модуля, до подъёма Pinia: вызов `useTaskStore()` там упадёт. Стор трогаем только внутри тунка, который `SidebarNav` разворачивает уже в setup-контексте. `now` идёт аргументом, иначе счётчик застрянет на вчерашнем дне после полуночи. Регрессия — `tests/router/tasks-nav.spec.ts`.

**`VITE_API_URL` задаётся вместе с префиксом `/api`.** `api/client.ts` подставляет переменную в `baseURL` как есть, а вызовы идут как `api.get('/tasks')` — значит для локального бэка нужно `http://localhost:3002/api`, иначе все запросы получают 404.

**Agile — тип проекта, а не режим отображения.** `Project.type: 'simple' | 'agile'` задаётся при создании и дальше не меняется; `viewMode` (`'list' | 'board'`) — только настройка отображения обычного проекта, у agile-проекта переключателя видов нет. Любое правило «это agile» читает `type`. Задача из agile-проекта уходит только в другой agile-проект (во Входящие нельзя), и запрет стоит на сервере во всех путях переноса. В `ProjectTaskService.moveTask` источник берётся из `task.projectId`, а не из URL: drop в сайдбаре кладёт в URL проект назначения. У старых agile-проектов в БД остаётся `viewMode = 'agile'` — это след для отката, его никто не читает.

**Agile-доска: колонки задаёт проект, вложенность рисуется поверх сетки.** В agile-проекте эпики и истории (`BoardGroup`, self-nesting ровно на два уровня) — это вложенные рамки **поверх** сквозной колоночной сетки, а не собственные мини-доски: заголовки колонок рендерятся один раз на всю доску, вложенные блоки наследуют сетку через `grid-template-columns: subgrid`. Горизонтальный скролл-контейнер на доске **ровно один** — если дать скролл каждой истории, они разъедутся и колонки перестанут быть сквозными. Сворачивание истории скрывает клетки, сохраняя заголовок, статус и действия; `board-collapse-store` хранит состояние по projectId/storyId в localStorage. Добавление задачи раскрывает историю. Оба правила сетки закрыты тестами-сторожами в `tests/features/projects/ui/AgileBoardView.spec.ts`. Задача без `groupId` — нормальное состояние, она попадает в блок «Без эпика», а не исчезает. Кнопки в шапках эпика и истории ставятся сразу за названием, не `ml-auto`: шапка тянется на всю ширину доски, и при доске шире экрана правый край уезжает за прокрутку.

**Спринты: доска — это активный спринт.** Вкладки agile-проекта: `tasks-project` (доска), `tasks-project-backlog`, `tasks-project-releases` и `tasks-project-map`. Доска показывает только задачи с `sprintId` активного спринта; без активного спринта — пустое состояние, сетки нет. Планирование (перенос между спринтами и бэклогом, старт, завершение) живёт только на вкладке «Бэклог». Связь задачи со спринтом — одно поле `Task.sprintId`, независимое от эпика и колонки. У задачи в спринте всегда есть колонка: сервер ставит первую колонку проекта, если её нет (`TaskService` и `ProjectTaskService.moveTask`). Задача, созданная на доске, создаётся с `sprintId` активного спринта. Активный спринт в проекте один — это держит и сервис, и уникальный частичный индекс `IDX_sprint_one_active`. `GET /projects/:id/sprints` отдаёт и закрытые (для подписи «(закрыт)» у задачи), экраны фильтруют их сами.

**Карта спринта.** `/tasks/project/:projectId/map?sprint=:sprintId` показывает выбранный спринт, по умолчанию активный. `buildSprintMap` — чистая проекция текущих сущностей, не исторический отчёт: task→story→epic→sprint, пустые назначенные истории и задачи без группы не теряются. Прогресс не зависит от collapse и не подменяет workflow истории. Двусторонняя mind map в `sprint-map-layout.ts`: спринт в центре, стороны эпиков выбираются с минимальной разницей числа листьев полного дерева; видимые ветки обеих сторон равномерно занимают общую высоту, а выбор сторон не зависит от collapse, потомки располагаются наружу, связи имеют общие ортогональные стволы; карточки горизонтальны и не перекрываются. Уровни детализации в `SprintMapCanvas` задают обзор эпиков/историй/задач, новый scope начинает с эпиков и сохраняет вложенные ветки свёрнутыми при последовательном раскрытии. SVG-связи и HTML-карточки в `SprintMapCanvas`; состояние веток хранится отдельно по проекту/спринту. Страница атомарно применяет актуальный снимок загрузки. Новая задача явно получает выбранный sprintId, выпущенный релиз не наследуется; новый эпик создаётся с первой историей. `use-sprint-map-create` сохраняет промежуточные ID для повтора назначения без дублей. Закрытый спринт запрещает добавление через карту; существующие редакторы сохраняют свои ограничения.

**Зависимости задач.** Таблица `task_dependencies` хранит пару `taskId` (зависимая задача) / `dependencyId` (предшественник), оба FK с CASCADE. `GET /api/tasks/dependencies/graph` читает граф владельца; `PUT /api/tasks/:id/dependencies` принимает `{ dependencyIds: string[] }` и возвращает канонический набор только этой задачи. Проверки владельца, frozen-source, self/duplicates и циклов вместе с заменой выполняются в одной `withSqliteAccess`-транзакции, иначе встречные запросы создадут цикл. `Task` API и workflow не меняются: ожидание вычисляется из текущего `completed` предшественников. `TaskDependencies` общий для страницы/preview: добавление/удаление сохраняется сразу, ошибка откатывает отображение, повтор применяет исходное действие к актуальным связям. Во время запроса действия заблокированы; смена задачи сбрасывает локальное состояние. Graph store сериализует записи одной задачи, объединяет ответы разных задач и отвергает снимки старой ревизии. Маршрутизатор зависимостей обходит прямоугольники видимых карточек, включая горизонтальные участки, и возвращает bounds всех направлений для fit. Карта проецирует скрытые концы на видимого предка; реальные имена и внешние ссылки остаются в панели. Не включать зависимости в иерархию/прогресс. Контракт и проверки: [task-dependencies](docs/tasks/task-dependencies.md).

**Релизы: срез по дате выпуска, не по доске.** Третья вкладка agile-проекта — `tasks-project-releases`. Связь — одно поле `Task.releaseId`, независимое от эпика, колонки и спринта; колонку релиз не трогает и на доске не фильтрует. В выпущенный (`released`) релиз задачу назначить нельзя, а «В релиз…» для эпика или истории (`POST …/releases/:id/assign-group`) не забирает задачи из выпущенных релизов — история выпуска не переписывается. Выпуск (`POST …/:id/release`) переносит только незавершённые задачи.

**Ключи задач `ALF-12`: хранится номер, не ключ.** У agile-проекта `taskKeyPrefix` (настройки проекта) и счётчик `nextTaskNumber`; у задачи — `number`, уникальный в проекте. Ключ собирает только `taskKey()` на фронте, поэтому смена префикса не требует миграции. Номер выдаёт `TaskNumberPort.allocate` (атомарный `UPDATE … RETURNING`; SQL начинается с перевода строки — иначе TypeORM отправляет `UPDATE` через `run()` и строки не вернутся). Новый путь появления задачи в agile-проекте обязан звать `allocate`, иначе у задачи не будет ключа; переезд в другой проект выдаёт новый номер. После `moveTask` фронт берёт `number`/`sprintId`/`releaseId` из ответа сервера — сервер меняет их при смене проекта.

**Страницы и быстрый просмотр задач, эпиков и историй.** `TaskView` (`/tasks/:taskId`) и `GroupView` (`/tasks/project/:projectId/group/:groupId`) рендерят общие редакторы `TaskDetailContent` и `GroupDetailContent` без overlay. Те же редакторы встроены в диалоговые оболочки; не дублировать формы для страниц. На странице переходы по иерархии используют обычные ссылки, в preview сохраняют смену диалогов. Канонические ссылки создают `taskLinkPath` и `groupLinkPath`, действия копирования/новой вкладки используют `EntityLinkActions`. Поиск зависимостей ограничивает список кандидатов, выбранные зависимости остаются видимыми.

**Быстрый просмотр групп — singleton.** Карточка группы (`GroupDetailDialog`) смонтирована один раз в `App.vue` и управляется синглтоном `useGroupDetail()`. Задачу из неё открывает `openTaskDetail(task)` — обработчик регистрирует `useTaskDetailHandlers` активного экрана. Переход карточка ↔ задача закрывает одну модалку и открывает другую, стека нет. Перед `confirm` модалку закрывают (как `handleDeleteFromDialog`): `ConfirmDialog` и диалоги на одном `z-50`, и открытая позже модалка перекрывает подтверждение. Дерево групп в `group-store` хранится по проектам (`groupsOf(projectId)`).

**Пункт `DropdownMenu`, открывающий поле ввода, отменяет возврат фокуса.** После выбора пункта reka-ui возвращает фокус на триггер меню, и только что смонтированное поле с автофокусом тут же его теряет (blur → отмена). Образец — `GroupActionsMenu.vue` (`@close-auto-focus` + `preventDefault` только для таких пунктов). happy-dom этот возврат не воспроизводит — проверять в браузере.

**Планирование историй.** Собственный nullable `BoardGroup.releaseId` задаёт релиз для новых задач истории, если при создании не передан `releaseId`; явный `null` или другой релиз имеет приоритет. Назначение истории или эпика атомарно обновляет истории и задачи, сохраняя выпущенные связи. Пустая назначенная история видна в релизе. Выпуск переносит незавершённые задачи и открытые истории; завершённые остаются в выпущенном релизе. Удаление релиза очищает обе связи через FK.

**Истории в бэклоге.** `BoardGroup.sprintId` хранит плановый спринт истории; пустая история показывается в назначенном блоке. История с задачами также появляется в блоках их спринтов, поэтому индивидуально перенесённые задачи остаются видимыми. Меню строки и drag за ручку истории вызывают `PATCH /projects/:projectId/groups/:id/sprint` с `{ sprintId: UUID | null }`: история и все её задачи вне закрытых спринтов переносятся атомарно, включая скрытые выполненные. Задачи закрытых спринтов сохраняются. Новая задача наследует спринт истории только при отсутствующем `sprintId`; явный `null` оставляет её в бэклоге. Завершение спринта переносит открытые истории, удаление очищает FK. Фильтры не ограничивают перенос и общий счётчик. Для drag историй используется группа `sprint-stories`, для задач — `sprint-backlog`; пустой блок имеет видимую область переноса истории. Drop задачи в строку принимает только задачи той же истории. Новая задача в истории выпущенного релиза создаётся с явным `releaseId: null`; будущий релиз можно выбрать в карточке задачи.

## Drag-and-drop (выбирать по контексту)

В кодбазе используются отдельные DnD-контроллеры по контексту. Не смешивать.

- **Кастомный движок на PointerEvents** в `features/tasks/lib/dnd/` (`useTaskDnd`, `useDragSource`, `useDropTarget`, `useReorderList`) + `<TaskDragGhost />` через teleport в `App.vue`. Используется для: reorder задач в Inbox (`TasksView`) и в проекте-list-без-колонок (`ProjectView` когда `columns.length === 0`), drop задач на проекты/Inbox в сайдбаре. Жесты: drag-handle (немедленно) + long-press 350ms на mobile + threshold 5px на desktop.
- **`vuedraggable`** в `features/projects/ui/BoardView.vue`, `BoardColumn.vue`. Используется для: задач внутри колонок board-view, переупорядочивания самих колонок. Не трогать без явной задачи.
- **Дерево проектов** — отдельный PointerEvents-контроллер `features/projects/lib/use-project-tree-drag.ts`: плоские видимые строки, удержание названия 350 мс запускает перенос, вертикаль выбирает место, горизонталь — уровень. Движение до удержания оставляет нативную прокрутку; click после переноса подавляется. Перенос ветки сохраняется атомарно через `PATCH /projects/:id/move` (`parentId`, `beforeId`, оба nullable). Не заменять двумя запросами parentId + reorder.
- **Drag-create в календаре** — `features/calendar/lib/use-create-slot-drag.ts` (рисование задачи по сетке часов). Использует те же константы (`LONG_PRESS_DELAY_MS=350`, `TOUCH_DRAG_THRESHOLD_PX=8`), что и `features/tasks/lib/dnd/use-drag-source.ts`, чтобы на mobile сохранять нативный scroll до осознанного long-press. На desktop drag стартует мгновенно.

# UI conventions — shadcn-vue

При работе с Vue UI (особенно `alfy-bot-frontend`) источник истины — `https://www.shadcn-vue.com/`, **не React-докс**.

Перед созданием нового UI-компонента:

1. Проверить `alfy-bot-frontend/src/components/ui/` — возможно уже есть.
2. Переиспользовать или расширить существующий.
3. Если нет — реализовать в стиле shadcn-vue репозитория.

Контекст:

- `alfy-bot-frontend/components.json` — каноничный shadcn config (`style: new-york`, `baseColor: neutral`, `iconLibrary: lucide`).
- Алиасы: `@/components`, `@/lib/utils` (`cn` для merge классов), `@/components/ui`, `@/lib`.
- Стек: Vue 3 `<script setup>` + TS + Tailwind v4 + reka-ui (примитивы под капотом shadcn-vue).
- Не добавлять брендинг-комментарии и AI-маркеры.

# Timezone conventions

Все операции с датой/временем уважают `User.timezone` (IANA, например `"Europe/Moscow"`).

## Backend (`alfy-bot`)

- В БД даты хранятся как **UTC**.
- Доменные функции (`recurrence.utils.ts`) работают с UTC-методами (`getUTCDay`, `setUTCDate`) и должны оставаться timezone-agnostic.
- Перед вызовом доменных функций — сдвинуть UTC к wall clock пользователя через `shiftToUserWallClock(date, timezone)` из [alfy-bot/src/modules/task/lib/timezone.ts](alfy-bot/src/modules/task/lib/timezone.ts).
- После — обратно через `shiftBackToUtc(date, timezone)`.
- Таймзону получать через `UserSettingsPort.getTimezone(userId)` — узкий порт, инжектится в сервисы.

## Frontend (`alfy-bot-frontend`)

- Локальное время браузера = таймзона пользователя.
- Утилиты дат (`recurrence.ts`, `dateTime.ts`) используют локальные методы (`getDay`, `setDate`), не UTC.
- Календарь и виртуальные проекции считаются в локальном времени — никаких явных конверсий.

# Locale & first day of week (frontend)

Локаль дат/календарей и первый день недели берутся из настроек пользователя (`User.language`, `User.firstDayOfWeek` — зеркало `timezone` на бэке). Единый реактивный источник на фронте — `composables/useLocale.ts`. Это только локаль дат/календарей, полного i18n всего UI нет.

- Любой reka-ui `<Calendar>` обязан получать `:locale="intlLocale"` + `:week-starts-on="weekStartsOn"` из `useLocale`, иначе он на дефолтах reka-ui (англ./воскресенье).
- Форматтеры дат (`features/tasks/lib/formatters.ts`, `features/calendar/lib/week.ts`) читают `dateFnsLocale.value` / `weekStartsOn.value` из `useLocale`, а не хардкодят `date-fns/locale`. `.value` читается в рендере → реактивный ре-рендер при смене настройки.
- Менять настройку — через `user-store.updateLanguage` / `updateFirstDayOfWeek` (пушат в `setLocalePrefs`). Дефолты: `ru`, понедельник (`1`).

Add as a new top-level ## Workflow Discipline section near the top of CLAUDE.md\n\n## Workflow Discipline
- When user invokes a new task (e.g. /up:make), START that task immediately. Do NOT divert to finalize or close prior tasks unless explicitly asked.
- Always verify the correct git worktree/branch BEFORE editing files. Run `git branch --show-current` and `pwd` first when working on branch-specific features.
- When user interrupts, STOP and ask what they want instead of continuing the previous plan.
Add as new ## Domain Data Conventions section\n\n## Domain Data Conventions
- Pull status/label strings from API objects (e.g. `status_obj.name`), never hardcode Russian/English status strings like 'Выполнен' or 'Не выполнен'.
- Distinguish template types carefully: orderTemplates vs geometry templates have different shapes — confirm before adding fields like `geometry` or attaching map/click handlers.
- When changing identifier values (e.g. product_code 'ARCHIVE_ORDER' → 'archive'), grep for all existing filter/consumer usages first.
Add as new ## Bug Diagnosis section\n\n## Bug Diagnosis
- Before proposing a CSS/styling fix, reproduce the actual symptom and confirm root cause. State your hypothesis explicitly and ask user to confirm before editing.
- For recurring/scheduled-task logic, ensure next-instance dates are 'on-or-after today', not 'next-by-rule from last completion'.
- Always respond in the language the user is writing in (Russian if they write Russian).


**Workflow и планирование спринтов.** `workflowStatusId` истории независим от колонок и выполнения задач; совместимый `status=open/done` отражает категорию каталога проекта. `planning` возвращает серверный расчёт минут, неизвестные оценки и текущую дату в таймзоне пользователя. Предложение состава ничего не пишет, применение выполняется одной атомарной командой; undo проверяет исходные назначения и изменения. Снимки спринта сохраняются на старте и закрытии, триггеры фиксируют все пути изменений активного состава. Исторический отчёт нельзя пересчитывать из текущих задач. В UI фоновое обновление спринтов не должно размонтировать workspace и терять undoToken.
