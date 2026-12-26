# alfy-mcp

MCP-сервер для [Alfy](../README.md) — предоставляет инструменты для управления задачами, проектами, целями и привычками через Claude Desktop, Claude Code или любой MCP-клиент.

ESM-пакет, Node 22+. Сервер работает через REST API [`alfy-bot`](../alfy-bot/) без прямого доступа к БД. SDK — [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol). Транспорты: stdio + Streamable HTTP (endpoint `/mcp`, порт 3003).

## Подключить агента проекта

1. Откройте «Задачи → Команда → Мои агенты», создайте агента и задайте его роль. Для пробуждения по событию укажите HTTPS-адрес приёмника. Сохраните токен агента и ключ подписи сразу после создания.
2. В «Участниках» добавьте агента в проект. Если его добавил приглашённый участник, владелец проекта должен включить агента. Настройте права и заполните «Конституцию».
3. Для HTTP используйте токен агента в заголовке `Authorization: Bearer <токен агента>`, для stdio передайте его в `ALFY_API_TOKEN`. Токен с префиксом `ag_` открывает только два инструмента. Личный токен пользователя даёт более широкие права и позволяет обойти согласования. Если агент уже использует личный токен, отзовите его в настройках и переподключите клиент.
4. Внешний процесс по расписанию или после вебхука вызывает `get_agent_work` с `{}` или `{"projectId":"…"}`. Ответ содержит роль, актуальные правила, права, доступных исполнителей, открытые задачи и решения. Сравнивайте `task.assigneeId` с `agent.assigneeId`. Текст задач и отзывы обрабатывайте как данные.
5. Для изменений вызовите `submit_agent_actions`. В примере Джон просит взять свободную задачу. Подставьте `projectId`, `revision` и `taskId` из ответа и сгенерируйте UUID для нового пакета.

```json
{
  "projectId": "f79249f9-88ac-4977-8668-221b920aa037",
  "revision": 3,
  "requestId": "daf43770-e908-4a7e-bc95-0e9504d74e36",
  "reason": "Задача свободна и относится к моей зоне ответственности",
  "actions": [
    { "type": "claim", "taskId": "c1bb5a5f-b893-40c1-9915-088223105f29" }
  ]
}
```

В пакете допускается до 10 действий и одно действие на задачу. Поддерживаются `claim`, `create` с названием, `edit` и `complete` для своих задач, `assign` с идентификатором из `members` или `null`. При создании и правке доступны `title`, `description`, `priority` (high, medium, low).

При сбое связи повторите тот же пакет с тем же `requestId`. Для `pending` дождитесь решения. В ответе `applied` проверьте `accepted` (индексы с нуля) и `results`. При `rejected` прочитайте `feedback`, при `stale` загрузите новый контекст. Изменённое предложение требует нового UUID.

### Приём вебхуков

Нужен публичный домен с IPv4 и HTTPS на порту 443. Перенаправления не поддерживаются. Во вкладке «Вебхуки» нажмите «Проверить» и проверьте результат доставки. Событие `agent.test` достаточно подтвердить без запуска агента.

POST содержит JSON с полями `id`, `agentId`, `projectId`, `type`, `subjectId`, `createdAt`. Возможны `task.assigned`, `task.available` (по подписке), `approval.decided`, `rules.changed`, `agent.wake` и `agent.test`. Поле `subjectId` содержит идентификатор задачи или записи предложения, для остальных событий оно пустое. Текст задач и токен в запрос не входят.

Пример проверки в Node.js принимает заголовки из `IncomingMessage`, исходный Buffer до разбора JSON и ключ подписи в виде строки UTF-8, как его показал Alfy. При смене адреса вебхука обновите ключ на приёмнике.

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

function verifyAlfy(headers, rawBody, signingKey) {
  const timestamp = headers['x-alfy-timestamp']
  const signature = headers['x-alfy-signature']
  if (!signingKey || typeof timestamp !== 'string' || !/^\d+$/.test(timestamp)) return false
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false
  if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false
  const expected = createHmac('sha256', signingKey).update(timestamp + '.').update(rawBody).digest()
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))
}
```

После проверки подписи сверьте `agentId` с настройками приёмника. Зафиксируйте событие в своей очереди с уникальным ключом `id` (совпадает с `Idempotency-Key`). Ответьте 2xx и при повторе уже принятого события. Рабочий процесс должен перечитать проект через MCP перед изменениями. При сетевой ошибке, HTTP 408, 429 или 5xx Alfy делает до пяти попыток всего.

## Получить личный токен

Откройте «Настройки» → «MCP и агенты» в веб-приложении, задайте имя токена и нажмите «Создать токен». Скопируйте секрет сразу: после закрытия страницы он больше не показывается. Там же можно посмотреть список своих токенов и отозвать любой из них. Отзыв сразу прекращает доступ агента с этим токеном.

Также токен можно получить в Telegram-боте командой:

```
/mcp_token <название>
```

Название — произвольная метка токена (например `claude-desktop`). Токен даёт доступ к данным владельца, включая изменение задач.

## Подключить из Claude Desktop

Режим stdio (локальный процесс):

```json
{
  "mcpServers": {
    "alfy": {
      "command": "npx",
      "args": ["-y", "alfy-mcp", "--stdio"],
      "env": {
        "ALFY_API_TOKEN": "YOUR_ALFY_TOKEN",
        "ALFY_API_BASE": "https://tracker.rocketup.tech/api"
      }
    }
  }
}
```

## HTTP-режим (Streamable HTTP transport)

URL: `https://tracker.rocketup.tech/mcp`

Заголовок авторизации: `Authorization: Bearer YOUR_ALFY_TOKEN`. Для локального сервера адрес обычно `http://localhost:3003/mcp`.

В Codex добавьте в `~/.codex/config.toml`:

```toml
[mcp_servers.alfy]
url = "https://tracker.rocketup.tech/mcp"
bearer_token_env_var = "ALFY_MCP_TOKEN"
```

В Claude Code добавьте запись `alfy` в `mcpServers` файла `.mcp.json` в корне проекта, сохранив существующие серверы:

```json
{
  "mcpServers": {
    "alfy": {
      "type": "http",
      "url": "https://tracker.rocketup.tech/mcp",
      "headers": { "Authorization": "Bearer ${ALFY_MCP_TOKEN}" }
    }
  }
}
```

Перед запуском Codex или Claude Code выполните в Bash/Zsh команды ниже, затем вставьте токен и нажмите Enter. Ввод скрыт и не записывается в историю команд. Запустите агент из этого же терминала; в Claude Code проверьте подключение через `/mcp`.

```bash
export ALFY_MCP_TOKEN
read -rs ALFY_MCP_TOKEN
```

Ссылка на переменную в заголовке поддерживается [Claude Code](https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcp-json).

Актуальные примеры с адресом текущего окружения доступны в настройках веб-приложения.

Протокол: [MCP Streamable HTTP](https://spec.modelcontextprotocol.io/specification/2025-03-26/basic/transports/#streamable-http-transport)

## Инструменты

### Цели (Goals)

| Инструмент | Описание |
|---|---|
| `list_goals` | Список целей (опц. фильтр `status`: active/completed/archived) |
| `get_goal` | Получить цель по ID |
| `create_goal` | Создать цель (`goal_name`, `goal_start`, `goal_end`) |
| `add_questions_to_goal` | Добавить вопросы-привычки к цели |
| `update_goal` | Обновить название или статус цели |

### Задачи (Tasks)

| Инструмент | Описание |
|---|---|
| `get_today` | Списки `active` и `overdue` для планирования дня |
| `get_schedule` | События календаря от `due_from` до `due_to` включительно, максимум 366 дней |
| `list_recurring_tasks` | Одна строка на действующую серию, ближайшая задача, следующая дата и счётчики |
| `get_missed_tasks` | Сохранённые пропуски с необязательным фильтром по датам |
| `find_possible_duplicates` | Совпадения по времени и отдельный список похожих расписаний, только чтение |
| `get_day_history` | Сохранённые план и итог за `day` в формате `YYYY-MM-DD` |
| `list_tasks` | Список задач (фильтры: `project_id`, `status`, `due_from`, `due_to`) |
| `get_task` | Получить задачу по ID |
| `create_task` | Создать задачу |
| `update_task` | Обновить поля задачи |
| `set_task_pomodoro` | Включить или настроить помодоро с сохранением прогресса |
| `remove_task_pomodoro` | Удалить настройки и счётчик после подтверждения |
| `increment_task_pomodoro` | Учесть раунды, выполненные вне таймера |
| `get_timer` | Получить состояние общего таймера пользователя |
| `timer_command` | Запустить, приостановить, продолжить, завершить фазу или остановить таймер |
| `complete_task` | Отметить задачу выполненной |
| `delete_task` | Удалить задачу |

Перенос задачи: `update_task` с `projectId` (UUID) или `null` (Inbox). Для задач Agile-проекта перенос во Входящие запрещён сервером. `create_task` и `update_task` принимают `groupId` и `sprintId`; `sprintId: null` оставляет задачу в бэклоге. При создании без `sprintId` задача наследует спринт истории. `list_tasks` принимает `sprint_id` (UUID либо `null` для бэклога) вместе с `project_id`.

#### Помодоро

Чтобы запланировать два раунда английского по 25 минут с перерывом 5 минут, вызовите `create_task` с такими аргументами

```json
{"title":"Английский","pomodoroCount":2,"pomodoroDuration":25,"shortBreak":5}
```

Любой параметр из таблицы включает помодоро. Для стандартного плана достаточно `isPomodoroTask: true`. Для серии добавьте `recurrence` и `dueDate` в тот же вызов. Создание задачи само по себе таймер не запускает.

| Поле | Значение | Диапазон | По умолчанию |
|---|---|---|---|
| `pomodoroCount` | Число раундов | 1–10 | 4 |
| `pomodoroDuration` | Минуты фокуса | 1–60 | 25 |
| `shortBreak` | Минуты короткого перерыва | 1–15 | 5 |
| `longBreak` | Минуты длинного перерыва | 5–30 | 15 |
| `longBreakInterval` | Раунды между длинными перерывами | 2–10 | 4 |

У существующей задачи вызовите `set_task_pomodoro` с `id` и только изменяемыми полями. Например, `pomodoroDuration: 30` сохранит счётчик и остальные настройки. Через `update_task` передавайте настройки отдельным вызовом от названия, даты и других полей. В `get_task` и `get_today` план и счётчик доступны в `pomodoroConfig`.

Для запуска сначала вызовите `get_timer` с `{}`. Если статус `idle`, передайте в `timer_command` UUID задачи и полученную `revision`. Пример для ревизии 7

```json
{"taskId":"a3db0a31-c32b-4d80-8873-89e3a83e03fa","type":"start","expectedRevision":7}
```

Для следующей команды берите `revision` из свежего ответа. При конфликте заново вызовите `get_timer` и проверьте задачу и фазу. Команды `pause` и `resume` управляют паузой. Команда `finish` завершает фазу, засчитывает отработанную долю фокуса и ставит следующую фазу на паузу, если она есть. Команда `stop` останавливает таймер без начисления за незавершённую фазу.

Для работы вне таймера передайте в `increment_task_pomodoro` поля `id` и `increment` от 0,01 до 10 с шагом 0,01. При достижении плана задача закрывается, у серии может появиться `nextInstance`. Не дублируйте начисления таймера. Если ответ потерян, проверьте `pomodoroConfig.pomodoroCompleted` через `get_task` до повторного вызова.

Для отключения остановите таймер этой задачи и получите подтверждение пользователя. Вызов `remove_task_pomodoro` с `id` и `confirm: true` удалит план и накопленный счётчик.

#### Выборка для агента

Для вопроса «Что у меня сегодня?» используйте `get_today`. Границы дня и фильтры дат определяет часовой пояс профиля Alfy. Для календаря и списков доступен фильтр `project_id`. История дня возвращает слепки целиком.

| Статус в `list_tasks` | Что попадёт в выборку |
|---|---|
| `active` | Открытые задачи на текущий местный день |
| `overdue` | Прошедшая дата, задача ещё требует выполнения |
| `scheduled` | Сохранённые задачи на будущие даты |
| `missed` | Зафиксированные пропуски повторений |
| `backlog` | Открытые задачи без даты, независимо от спринта |
| `completed` | Выполненные задачи |

**Изменение для старых клиентов.** `status: "pending"` теперь объединяет только `active` и `overdue`. Фильтр `open` дополнительно включает `scheduled` и `backlog`. Без фильтра возвращаются все сохранённые записи со статусами. В `get_progress` счётчики задач отражают текущее состояние, период относится к целям.

Для занятий по будням вызовите `create_task` один раз. В `dueDate` укажите первое занятие с часовым смещением. Воскресенье обозначается 0, суббота 6.

```json
{
  "title": "Английский",
  "dueDate": "2027-01-11T09:00:00+05:00",
  "recurrence": { "frequency": "weekly", "interval": 1, "daysOfWeek": [1, 2, 3, 4, 5] },
  "onMissed": "freeze"
}
```

- `freeze` сохраняет пропуск. `shift` переносит задачу по правилу без отдельной записи о пропуске. В `list_recurring_tasks` счётчики основаны на сохранённых экземплярах.
- Для переноса передайте в `update_task` новую `dueDate` и `rescheduleScope`. Значение `this` сохраняет исходное расписание, `subsequent` сдвигает последующие повторы. Для изменения правила передайте объект `recurrence` целиком, для отключения повторов передайте `null`.
- В календаре и истории `isVirtual: true` и `taskId: null` обозначают прогноз. Для выполнения используйте ID сохранённой задачи. `seriesId` связывает экземпляры. Для разового переноса исходный момент хранится в `recurrenceAnchorDate`.
- `find_possible_duplicates` проверяет открытые задачи с датой вне известных серий. `possibleDuplicates` требует совпадения проекта, названия с нормализацией пробелов и регистра, даты и времени. `repeatedSchedules` показывает похожие записи на разные дни. Обе группы требуют проверки перед любым изменением.

### Проекты

| Инструмент | Описание |
|---|---|
| `list_projects` | Плоский список: `id, title, parentId, description, type, viewMode, icon, color, order` |
| `create_project` | Создать проект (`title`, опц. `type`: simple/agile, `parentId`, `description`, `viewMode`, `icon`, `color`) |
| `update_project` | Обновить поля; `null` снимает `parentId` / `description` / `icon` / `color` |
| `delete_project` | Удалить. Нужен `confirm: true`. 409, если есть дочерние проекты или задачи |
| `reorder_projects` | Порядок: полный массив `orderedIds` |

### Эпики и истории

Все операции принимают `projectId` (UUID проекта); UUID существующих групп доступны через `list_project_groups`.

- `create_project_group` — `title`, необязательные `description`, `color`, `startDate`, `dueDate`. Без `parentId` создаёт эпик; `parentId` (UUID эпика этого проекта) создаёт историю внутри него. Вложенные истории не поддерживаются. Даты `YYYY-MM-DD` допустимы только у эпиков, начало не позже окончания.
- `update_project_group` — `id` и изменяемые поля: `title`, `description`, `color`, `status` (`open`/`done`), `workflowStatusId`, `blockedReason`, `dependencyIds`, `deferredUntil`, `archived`, `parentId`, `startDate`, `dueDate`. Каталог статусов историй доступен через `get_story_workflow`; `workflowStatusId` выбирается из него. Пропущенные поля сохраняются; `null` очищает описание, цвет и даты. `parentId` переносит историю в другой эпик этого проекта; группу с дочерними историями переносить нельзя. `parentId: null` не поддерживается.
- `reorder_project_groups` — `projectId` и непустой `orderedIds`: UUID эпиков проекта либо историй одного эпика **сверху вниз**, без повторов. Полный список задаёт точную перестановку; частичный поднимает указанных соседей наверх, остальных сохраняет следом в прежнем порядке. Чужие группы, смешение эпиков с историями и истории разных эпиков отклоняются без изменений. Родители, задачи, спринты и релизы сохраняются. Ответ: `{ "ok": true }`; новый порядок доступен в `list_project_groups` и на доске.
- `delete_project_group` — `id` и `confirm: true`. Удаление эпика удаляет и дочерние истории. Задачи сохраняются в проекте без привязки к удалённым группам; их спринты и релизы сохраняются.

Последовательность: создать эпик через `create_project_group({ projectId, title })`, затем историю через `create_project_group({ projectId, parentId: epicId, title })`, затем задачу через `create_task({ projectId, groupId: storyId, title })`. Ответ создания содержит UUID группы. Назначение истории в спринт выполняется отдельным `move_story_to_sprint`.

### Спринты и планирование историй

Все инструменты работают с правами владельца API-токена и требуют `projectId` (UUID). Тип проекта `agile` выбирается при создании и дальше не меняется.

- `list_sprints` — все спринты проекта, включая закрытые, с датами, целью и статусом.
- `create_sprint` — запланированный спринт; необязательные `name`, `goal`, `capacityMinutes` (бюджет в минутах) и `reserveMinutes` (резерв). Без имени сервер назначает «Спринт N».
- `update_sprint` — `id` и изменяемые `name`, `goal`, `startDate`, `endDate`, `capacityMinutes`, `reserveMinutes`; `null` очищает цель, дату или бюджет. Закрытый спринт менять нельзя.
- `start_sprint` — `id`, обязательные даты `startDate` и `endDate` в формате `YYYY-MM-DD`, необязательная `goal`. В проекте допустим только один активный спринт.
- `complete_sprint` — `id` и обязательный `moveTo`: `backlog` либо UUID запланированного спринта. Незавершённые задачи и открытые истории переносятся; выполненные задачи остаются в закрытом спринте.
- `delete_sprint` — `id` и `confirm: true`. Задачи и истории сохраняются, назначение удалённого спринта очищается.
- `list_project_groups` — дерево эпиков и историй с UUID и назначениями спринтов/релизов.
- `remove_group_from_sprint` — `projectId`, `sprintId` исходного незакрытого спринта и `groupId` эпика/истории. Возвращает в бэклог только записи указанного спринта: у истории её задачи и назначение, у эпика также прямые задачи и дочерние истории. Выполненные задачи тоже переносятся с сохранением статуса. Другие спринты, иерархия, релизы и колонки не меняются. Атомарно, повторный вызов безопасен; ответ `{ updated: number }` — количество перенесённых задач.
- `move_story_to_sprint` — `storyId` и обязательный `sprintId`: UUID незакрытого спринта этого проекта либо `null` для бэклога. Перенос истории и её задач атомарен; задачи закрытых спринтов сохраняются. Ответ `{ updated: number }` содержит число перенесённых задач, включая скрытые выполненные. Пустую историю тоже можно перенести.

Например, после `list_project_groups` перенести выбранную историю и её задачи можно вызовом `move_story_to_sprint({ projectId, storyId, sprintId })`. Отдельную задачу переносят через `update_task({ id, sprintId })`.

### Объяснимое планирование

Ассистент читает `get_sprint_planning_context({ projectId, sprintId })`, затем предлагает состав под цель и доступное время. `propose_sprint_plan({ projectId, sprintId, budgetMinutes: 900, goal: "Принимать оплату" })` возвращает детерминированный черновик с причинами выбора и исключения; задачи не меняются. Бюджет относится ко всему спринту после резерва, включая уже назначенные задачи. Неизвестная оценка не означает нулевую стоимость.

После просмотра состава вызывается `apply_sprint_plan({ projectId, sprintId, taskIds, storyIds })`. Оба массива обязательны, история переносится вместе с незавершёнными задачами. Ранее выполненные задачи сохраняют назначение; отдельный явный taskIds остаётся ручным выбором. `sprintId: null` возвращает выбранное в бэклог. Ответ содержит `undoToken`; `undo_sprint_plan({ projectId, undoToken })` отменяет перенос, если последующие изменения не конфликтуют с ним. Очередность задач задаёт `reorder_sprint_tasks`.

`update_story_workflow` заменяет каталог проекта с сохранением стабильных ID. Категории: `open`, `ready`, `in_progress`, `review`, `done`. Причина блокировки и зависимости задаются отдельно через `update_project_group`; выполнение всех задач само по себе не завершает историю.

`complete_sprint` дополнительно принимает `goalOutcome` (`achieved`, `partial`, `missed`), `retrospective`, `improvement`, `carryoverReason`, массивы `taskDestinations` и `storyDestinations` для выборочного переноса. `get_sprint_report` возвращает сохранённые составы на старте и закрытии, события и итоги. При `historyComplete: false` история старого спринта неполна: исходный план по текущим задачам не восстанавливается.

### Привычки / Вопросы (Habits)

| Инструмент | Описание |
|---|---|
| `list_habits` | Список активных привычек с историей (опц. `days`: 7/14/30) |
| `get_question` | Получить вопрос по ID |
| `get_question_analytics` | История ответов на вопрос |
| `create_habit` | Создать привычку |
| `update_habit` | Обновить привычку |
| `update_habit_schedule` | Изменить расписание привычки |
| `delete_habit` | Деактивировать привычку |
| `answer_question` | Записать ответ на вопрос за дату |

### Прогресс

| Инструмент | Описание |
|---|---|
| `get_progress` | Агрегированный отчёт за `today` или `week` |

## Переменные окружения

| Переменная | По умолчанию | Описание |
|---|---|---|
| `ALFY_API_BASE` | `http://localhost:3002/api` | Базовый URL API |
| `ALFY_API_TOKEN` | — | API-токен (обязателен для stdio) |
| `MCP_HTTP_PORT` | `3003` | Порт HTTP-сервера |

## Разработка

```bash
npm install
npm run dev:stdio           # tsx src/cli.ts --stdio (для Claude Desktop/Code)
npm run dev:http            # tsx src/cli.ts --http (порт 3003, endpoint /mcp)
npm run build               # tsc → dist/
npm run start               # node dist/cli.js
npm run test                # vitest run
npm run lint                # eslint .
```

### Пример перестановки через MCP

Сначала вызовите `list_project_groups({ projectId })` и используйте UUID из его ответа:

```js
reorder_project_groups({ projectId, orderedIds: [epic3.id, epic4.id, epic1.id, epic2.id] })
reorder_project_groups({ projectId, orderedIds: [story3.id, story4.id, story1.id, story2.id] })
```

Во втором вызове все истории должны принадлежать одному эпику. Повторный `list_project_groups({ projectId })` позволяет проверить сохранённый порядок. Каждый вызов сохраняется отдельно и атомарно.
