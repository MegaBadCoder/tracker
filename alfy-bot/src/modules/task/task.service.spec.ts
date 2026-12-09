import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TaskService } from './task.service';
import { TaskRepositoryPort } from './domain/task-repository.port';
import { TaskLinkPort } from './domain/task-link.port';
import { UserSettingsPort } from './domain/user-settings.port';
import { ProjectTypeQueryPort } from './domain/project-type.port';
import { BoardGroupQueryPort } from './domain/board-group-query.port';
import { SprintQueryPort } from './domain/sprint-query.port';
import { ReleaseQueryPort } from './domain/release-query.port';
import { TaskNumberPort } from './domain/task-number.port';
import { Task, PomodoroConfig } from '../../shared/entities';
import type { RecurrenceRule } from '../../shared/types/recurrence.types';

function makeTask(overrides: Partial<Task> = {}): Task {
  const task = new Task();
  Object.assign(task, {
    id: 'task-1',
    userId: 1,
    title: 'Тестовая задача',
    description: null,
    completed: false,
    priority: null,
    dueDate: null,
    recurrenceAnchorDate: null,
    deadline: null,
    location: null,
    tags: null,
    checklist: null,
    pomodoroConfig: null,
    recurrence: null,
    recurringCompletedCount: 0,
    recurringParentId: null,
    isAutoCreated: false,
    recurringParent: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });
  return task;
}

function makePomodoroConfig(
  overrides: Partial<PomodoroConfig> = {},
): PomodoroConfig {
  const config = new PomodoroConfig();
  Object.assign(config, {
    id: 'pomo-1',
    taskId: 'task-1',
    pomodoroCount: 4,
    pomodoroDuration: 25,
    shortBreak: 5,
    longBreak: 15,
    longBreakInterval: 4,
    pomodoroCompleted: 0,
    ...overrides,
  });
  return config;
}

describe('TaskService', () => {
  let service: TaskService;
  let repo: Record<string, jest.Mock>;
  let linkPort: Record<string, jest.Mock>;
  let projectTypeQuery: Record<string, jest.Mock>;
  let boardGroupQuery: Record<string, jest.Mock>;
  let sprintQuery: Record<string, jest.Mock>;
  let releaseQuery: Record<string, jest.Mock>;
  let taskNumbers: Record<string, jest.Mock>;

  beforeEach(async () => {
    repo = {
      exclusive: jest.fn((work: () => Promise<unknown>) => work()),
      findAllByUser: jest.fn().mockResolvedValue([]),
      findById: jest.fn().mockResolvedValue(null),
      findByIds: jest.fn().mockResolvedValue([]),
      create: jest
        .fn()
        .mockImplementation((data) => Promise.resolve(makeTask(data))),
      save: jest.fn().mockImplementation((task) => Promise.resolve(task)),
      update: jest
        .fn()
        .mockImplementation((id, _userId, data) =>
          Promise.resolve(makeTask({ id, ...data })),
        ),
      delete: jest.fn().mockResolvedValue(true),
      incrementPomodoroCompleted: jest.fn().mockResolvedValue(undefined),
      updateChecklist: jest
        .fn()
        .mockImplementation((task, data) =>
          Promise.resolve(makeTask({ ...task, checklist: data })),
        ),
      findByParentId: jest.fn().mockResolvedValue([]),
      deleteByParentId: jest.fn().mockResolvedValue(undefined),
      clearParentId: jest.fn().mockResolvedValue(undefined),
      updatePomodoroConfig: jest.fn().mockImplementation((task, data) => {
        if (data === null) {
          return Promise.resolve(makeTask({ ...task, pomodoroConfig: null }));
        }
        const config = task.pomodoroConfig
          ? makePomodoroConfig({ ...task.pomodoroConfig, ...data })
          : makePomodoroConfig(data);
        return Promise.resolve(makeTask({ ...task, pomodoroConfig: config }));
      }),
    };

    linkPort = {
      findGoalIdsByTaskIds: jest.fn().mockResolvedValue(new Map()),
      replaceGoalLinks: jest.fn().mockResolvedValue(undefined),
      findTaskIdsByGoal: jest.fn().mockResolvedValue([]),
      replaceTaskLinksForGoal: jest.fn().mockResolvedValue(undefined),
      filterOwnedGoalIds: jest
        .fn()
        .mockImplementation((_userId: number, ids: number[]) =>
          Promise.resolve([...new Set(ids)]),
        ),
      copyGoalLinks: jest.fn().mockResolvedValue(undefined),
    };

    const userSettings = {
      getTimezone: jest.fn().mockResolvedValue('UTC'),
    };

    projectTypeQuery = {
      getType: jest.fn().mockResolvedValue('simple'),
    };

    boardGroupQuery = {
      getProjectId: jest.fn().mockResolvedValue(null),
      getStoryRelease: jest.fn().mockResolvedValue(null),
      getStorySprint: jest.fn().mockResolvedValue(null),
    };

    sprintQuery = {
      getSprint: jest.fn().mockResolvedValue(null),
      firstColumnId: jest.fn().mockResolvedValue(null),
    };

    releaseQuery = {
      getRelease: jest.fn().mockResolvedValue(null),
    };

    taskNumbers = {
      allocate: jest.fn().mockResolvedValue(null),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TaskService,
        { provide: TaskRepositoryPort, useValue: repo },
        { provide: TaskLinkPort, useValue: linkPort },
        { provide: UserSettingsPort, useValue: userSettings },
        { provide: ProjectTypeQueryPort, useValue: projectTypeQuery },
        { provide: BoardGroupQueryPort, useValue: boardGroupQuery },
        { provide: SprintQueryPort, useValue: sprintQuery },
        { provide: ReleaseQueryPort, useValue: releaseQuery },
        { provide: TaskNumberPort, useValue: taskNumbers },
      ],
    }).compile();

    service = module.get(TaskService);
  });

  describe('getOne', () => {
    it('возвращает задачу пользователя с конфигурацией и целями', async () => {
      const task = makeTask({ pomodoroConfig: makePomodoroConfig() });
      repo.findById.mockResolvedValue(task);
      linkPort.findGoalIdsByTaskIds.mockResolvedValue(
        new Map([[task.id, [7, 8]]]),
      );

      expect(await service.getOne(1, task.id)).toEqual({
        ...task,
        goalIds: [7, 8],
      });
      expect(repo.findById).toHaveBeenCalledWith(task.id, 1);
      expect(linkPort.findGoalIdsByTaskIds).toHaveBeenCalledWith(1, [task.id]);
    });

    it('возвращает пустые цели без связей', async () => {
      repo.findById.mockResolvedValue(makeTask());
      expect((await service.getOne(1, 'task-1')).goalIds).toEqual([]);
    });

    it('отказывает для отсутствующей или чужой задачи до чтения целей', async () => {
      await expect(service.getOne(1, 'missing')).rejects.toThrow(
        NotFoundException,
      );
      expect(linkPort.findGoalIdsByTaskIds).not.toHaveBeenCalled();
    });
  });

  describe('релиз истории при создании', () => {
    beforeEach(() => {
      boardGroupQuery.getProjectId.mockResolvedValue('proj-1');
      boardGroupQuery.getStoryRelease.mockResolvedValue({
        projectId: 'proj-1',
        releaseId: 'r1',
      });
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-1',
        status: 'planned',
      });
    });

    it('наследует релиз истории при отсутствии явного значения', async () => {
      const task = await service.create(1, {
        title: 'Task',
        projectId: 'proj-1',
        groupId: 'story',
      });
      expect(task.releaseId).toBe('r1');
    });

    it('явный null отключает наследование', async () => {
      const task = await service.create(1, {
        title: 'Task',
        projectId: 'proj-1',
        groupId: 'story',
        releaseId: null,
      });
      expect(task.releaseId).toBeNull();
    });

    it('явный релиз имеет приоритет', async () => {
      const task = await service.create(1, {
        title: 'Task',
        projectId: 'proj-1',
        groupId: 'story',
        releaseId: 'r2',
      });
      expect(task.releaseId).toBe('r2');
    });

    it('не наследует выпущенный релиз', async () => {
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-1',
        status: 'released',
      });
      await expect(
        service.create(1, {
          title: 'Task',
          projectId: 'proj-1',
          groupId: 'story',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.create).not.toHaveBeenCalled();
    });
  });

  describe('create — простая задача', () => {
    it('создаёт задачу без pomodoroConfig', async () => {
      const result = await service.create(1, {
        title: 'Купить молоко',
      });

      expect(repo.create).toHaveBeenCalledTimes(1);

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.title).toBe('Купить молоко');
      expect(arg.userId).toBe(1);
      expect(arg.pomodoroConfig).toBeUndefined();
      expect(result.title).toBe('Купить молоко');
    });

    it('передаёт description, priority, tags', async () => {
      await service.create(1, {
        title: 'Задача',
        description: 'Описание',
        priority: 'high',
        tags: ['работа'],
      });

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.description).toBe('Описание');
      expect(arg.priority).toBe('high');
      expect(arg.tags).toEqual(['работа']);
    });

    it('парсит dueDate и deadline в Date', async () => {
      await service.create(1, {
        title: 'Задача',
        dueDate: '2026-03-15T00:00:00.000Z',
        deadline: '2026-03-20T00:00:00.000Z',
      });

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.dueDate).toBeInstanceOf(Date);
      expect(arg.deadline).toBeInstanceOf(Date);
    });
  });

  describe('create — помодоро задача (дефолтные настройки)', () => {
    it('создаёт задачу с pomodoroConfig при isPomodoroTask=true', async () => {
      await service.create(1, {
        title: 'Помодоро задача',
        isPomodoroTask: true,
      });

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.pomodoroConfig).toBeInstanceOf(PomodoroConfig);
      // Без явных значений — поля не задаются (дефолты применяются на уровне БД)
    });
  });

  describe('create — помодоро задача (кастомные настройки)', () => {
    it('применяет пользовательские значения помодоро', async () => {
      await service.create(1, {
        title: 'Кастом помодоро',
        isPomodoroTask: true,
        pomodoroCount: 8,
        pomodoroDuration: 50,
        shortBreak: 10,
        longBreak: 30,
        longBreakInterval: 2,
      });

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.pomodoroConfig).toBeInstanceOf(PomodoroConfig);
      expect(arg.pomodoroConfig!.pomodoroCount).toBe(8);
      expect(arg.pomodoroConfig!.pomodoroDuration).toBe(50);
      expect(arg.pomodoroConfig!.shortBreak).toBe(10);
      expect(arg.pomodoroConfig!.longBreak).toBe(30);
      expect(arg.pomodoroConfig!.longBreakInterval).toBe(2);
    });

    it('частично переопределяет настройки', async () => {
      await service.create(1, {
        title: 'Частичные настройки',
        isPomodoroTask: true,
        pomodoroDuration: 45,
      });

      const config = repo.create.mock.calls[0][0]
        .pomodoroConfig as PomodoroConfig;
      expect(config.pomodoroDuration).toBe(45);
      // Остальные поля не заданы — дефолты применит БД
      expect(config.pomodoroCount).toBeUndefined();
    });
  });

  describe('create — isPomodoroTask=false не создаёт конфиг', () => {
    it('игнорирует помодоро-поля если isPomodoroTask не true', async () => {
      await service.create(1, {
        title: 'Обычная',
        isPomodoroTask: false,
        pomodoroCount: 8,
      });

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.pomodoroConfig).toBeUndefined();
    });
  });

  describe('create — groupId', () => {
    it('создаёт задачу с группой своего проекта', async () => {
      boardGroupQuery.getProjectId.mockResolvedValue('proj-1');

      const result = await service.create(1, {
        title: 'В эпике',
        projectId: 'proj-1',
        groupId: 'group-1',
      });

      expect(boardGroupQuery.getProjectId).toHaveBeenCalledWith('group-1');
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ groupId: 'group-1', projectId: 'proj-1' }),
      );
      expect(result.groupId).toBe('group-1');
    });

    it('бросает BadRequestException при группе чужого проекта', async () => {
      boardGroupQuery.getProjectId.mockResolvedValue('proj-2');

      await expect(
        service.create(1, {
          title: 'Чужая группа',
          projectId: 'proj-1',
          groupId: 'group-1',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('бросает BadRequestException при groupId без проекта', async () => {
      await expect(
        service.create(1, {
          title: 'Без проекта',
          groupId: 'group-1',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.create).not.toHaveBeenCalled();
      expect(boardGroupQuery.getProjectId).not.toHaveBeenCalled();
    });
  });

  describe('create — sprintId', () => {
    it('наследует спринт истории и первую колонку без явного sprintId', async () => {
      boardGroupQuery.getProjectId.mockResolvedValue('proj-1');
      boardGroupQuery.getStorySprint.mockResolvedValue({
        projectId: 'proj-1',
        sprintId: 'sprint-1',
      });
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-1',
        status: 'planned',
      });
      sprintQuery.firstColumnId.mockResolvedValue('col-first');

      const task = await service.create(1, {
        title: 'Новая',
        projectId: 'proj-1',
        groupId: 'story',
      });

      expect(task.sprintId).toBe('sprint-1');
      expect(task.columnId).toBe('col-first');
    });

    it('явный null отменяет наследование спринта истории', async () => {
      boardGroupQuery.getProjectId.mockResolvedValue('proj-1');
      boardGroupQuery.getStorySprint.mockResolvedValue({
        projectId: 'proj-1',
        sprintId: 'sprint-1',
      });

      const task = await service.create(1, {
        title: 'В бэклог',
        projectId: 'proj-1',
        groupId: 'story',
        sprintId: null,
      });

      expect(task.sprintId).toBeNull();
      expect(boardGroupQuery.getStorySprint).not.toHaveBeenCalled();
    });
    it('создаёт задачу в спринте своего проекта и проставляет первую колонку', async () => {
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-1',
        status: 'planned',
      });
      sprintQuery.firstColumnId.mockResolvedValue('col-first');

      const result = await service.create(1, {
        title: 'В спринте',
        projectId: 'proj-1',
        sprintId: 'sprint-1',
      });

      expect(sprintQuery.getSprint).toHaveBeenCalledWith('sprint-1');
      expect(sprintQuery.firstColumnId).toHaveBeenCalledWith('proj-1');
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          sprintId: 'sprint-1',
          columnId: 'col-first',
        }),
      );
      expect(result.columnId).toBe('col-first');
    });

    it('не трогает заданный columnId', async () => {
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-1',
        status: 'active',
      });

      await service.create(1, {
        title: 'В спринте',
        projectId: 'proj-1',
        sprintId: 'sprint-1',
        columnId: 'col-2',
      });

      expect(sprintQuery.firstColumnId).not.toHaveBeenCalled();
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ sprintId: 'sprint-1', columnId: 'col-2' }),
      );
    });

    it('оставляет columnId пустым, если у проекта нет колонок', async () => {
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-1',
        status: 'planned',
      });
      sprintQuery.firstColumnId.mockResolvedValue(null);

      const result = await service.create(1, {
        title: 'Без колонок',
        projectId: 'proj-1',
        sprintId: 'sprint-1',
      });

      expect(result.columnId ?? null).toBeNull();
    });

    it('бросает BadRequestException при спринте чужого проекта', async () => {
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-2',
        status: 'planned',
      });

      await expect(
        service.create(1, {
          title: 'Чужой спринт',
          projectId: 'proj-1',
          sprintId: 'sprint-1',
        }),
      ).rejects.toThrow('Sprint does not belong to the task project');
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('бросает BadRequestException при несуществующем спринте', async () => {
      sprintQuery.getSprint.mockResolvedValue(null);

      await expect(
        service.create(1, {
          title: 'Нет спринта',
          projectId: 'proj-1',
          sprintId: 'sprint-1',
        }),
      ).rejects.toThrow('Sprint does not belong to the task project');
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('бросает BadRequestException при закрытом спринте', async () => {
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-1',
        status: 'closed',
      });

      await expect(
        service.create(1, {
          title: 'Закрытый',
          projectId: 'proj-1',
          sprintId: 'sprint-1',
        }),
      ).rejects.toThrow('Cannot assign a task to a closed sprint');
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('бросает BadRequestException при sprintId без проекта', async () => {
      await expect(
        service.create(1, { title: 'Без проекта', sprintId: 'sprint-1' }),
      ).rejects.toThrow('Cannot assign a sprint to a task without a project');
      expect(repo.create).not.toHaveBeenCalled();
      expect(sprintQuery.getSprint).not.toHaveBeenCalled();
    });
  });

  describe('create — releaseId', () => {
    it('создаёт задачу в релизе своего проекта', async () => {
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-1',
        status: 'planned',
      });

      await service.create(1, {
        title: 'В релизе',
        projectId: 'proj-1',
        releaseId: 'release-1',
      });

      expect(releaseQuery.getRelease).toHaveBeenCalledWith('release-1');
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ releaseId: 'release-1' }),
      );
    });

    it('бросает BadRequestException при релизе чужого проекта', async () => {
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-2',
        status: 'planned',
      });

      await expect(
        service.create(1, {
          title: 'Чужой релиз',
          projectId: 'proj-1',
          releaseId: 'release-1',
        }),
      ).rejects.toThrow('Release does not belong to the task project');
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('бросает BadRequestException при несуществующем релизе', async () => {
      releaseQuery.getRelease.mockResolvedValue(null);

      await expect(
        service.create(1, {
          title: 'Нет релиза',
          projectId: 'proj-1',
          releaseId: 'release-1',
        }),
      ).rejects.toThrow('Release does not belong to the task project');
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('бросает BadRequestException при выпущенном релизе', async () => {
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-1',
        status: 'released',
      });

      await expect(
        service.create(1, {
          title: 'Выпущенный',
          projectId: 'proj-1',
          releaseId: 'release-1',
        }),
      ).rejects.toThrow('Cannot assign a task to a released release');
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('бросает BadRequestException при releaseId без проекта', async () => {
      await expect(
        service.create(1, { title: 'Без проекта', releaseId: 'release-1' }),
      ).rejects.toThrow('Release does not belong to the task project');
      expect(repo.create).not.toHaveBeenCalled();
      expect(releaseQuery.getRelease).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('обновляет поля задачи', async () => {
      repo.findById.mockResolvedValue(makeTask());

      const result = await service.update(1, 'task-1', {
        title: 'Новое название',
      });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Новое название',
        }),
      );
      expect(result.task.title).toBe('Новое название');
    });

    it('priority: null сбрасывает приоритет', async () => {
      repo.findById.mockResolvedValue(makeTask({ priority: 'high' }));

      const result = await service.update(1, 'task-1', { priority: null });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ priority: null }),
      );
      expect(result.task.priority).toBeNull();
    });

    it('бросает NotFoundException если задача не найдена', async () => {
      repo.findById.mockResolvedValue(null);

      await expect(service.update(1, 'nope', { title: 'X' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('завершает задачу с isOverdue=true после freeze, сбрасывает isOverdue и не создаёт дубль', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          id: 'task-1',
          isOverdue: true,
          recurrence: null,
          recurringCompletedCount: 3,
        }),
      );

      const result = await service.update(1, 'task-1', { completed: true });

      expect(result.task.completed).toBe(true);
      expect(result.task.isOverdue).toBe(false);
      expect(result.task.recurringCompletedCount).toBe(3);
      expect(result.nextInstance).toBeUndefined();
      expect(repo.create).not.toHaveBeenCalled();
      expect(repo.save).toHaveBeenCalledTimes(1);
    });

    it('при переносе dueDate задачи с isOverdue=true вперёд сбрасывает isOverdue', async () => {
      const futureDue = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
      repo.findById.mockResolvedValue(
        makeTask({
          id: 'task-1',
          isOverdue: true,
          recurrence: null,
          dueDate: new Date('2020-01-01T10:00:00.000Z'),
        }),
      );

      const result = await service.update(1, 'task-1', {
        dueDate: futureDue.toISOString(),
      });

      expect(result.task.dueDate).toEqual(futureDue);
      expect(result.task.isOverdue).toBe(false);
    });

    it('разрешает редактировать title задачи с isOverdue=true, сохраняя isOverdue', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ id: 'task-1', isOverdue: true, recurrence: null }),
      );

      const result = await service.update(1, 'task-1', { title: 'Новое' });

      expect(result.task.title).toBe('Новое');
      expect(result.task.isOverdue).toBe(true);
      expect(repo.save).toHaveBeenCalledTimes(1);
    });

    it('размороженная задача без recurrence на будущем слоте не блокирует создание преемника серии', async () => {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const dayAfter = new Date(tomorrow.getTime() + 24 * 60 * 60 * 1000);
      const active = makeTask({
        id: 'active-1',
        recurringParentId: 'root-1',
        dueDate: tomorrow,
        recurrence: { frequency: 'daily', interval: 1 },
        isOverdue: false,
      });
      const unfrozenPast = makeTask({
        id: 'root-1',
        recurringParentId: null,
        dueDate: dayAfter,
        recurrence: null,
        isOverdue: false,
      });
      repo.findById.mockImplementation(async (id) =>
        id === 'active-1' ? active : unfrozenPast,
      );
      repo.findByParentId.mockResolvedValue([active, unfrozenPast]);

      const result = await service.update(1, 'active-1', { completed: true });

      expect(repo.create).toHaveBeenCalledTimes(1);
      expect(result.nextInstance).toBeDefined();
      expect(result.nextInstance?.id).not.toBe('root-1');
    });

    it('смена projectId обнуляет groupId в той же записи', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', groupId: 'group-1' }),
      );

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-2',
      });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-2', groupId: null }),
      );
      expect(result.task.groupId).toBeNull();
    });

    it('бросает BadRequestException при переносе задачи из agile-проекта в обычный', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-agile' }));
      projectTypeQuery.getType.mockImplementation((id: string) =>
        Promise.resolve(id === 'proj-agile' ? 'agile' : 'simple'),
      );

      await expect(
        service.update(1, 'task-1', { projectId: 'proj-simple' }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('бросает BadRequestException при переносе задачи из agile-проекта в null (Входящие)', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-agile' }));
      projectTypeQuery.getType.mockResolvedValue('agile');

      await expect(
        service.update(1, 'task-1', { projectId: null }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('разрешает перенос задачи из agile-проекта в другой agile-проект', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-agile-1' }));
      projectTypeQuery.getType.mockResolvedValue('agile');

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-agile-2',
      });

      expect(result.task.projectId).toBe('proj-agile-2');
    });

    it('разрешает перенос задачи из обычного проекта в agile-проект', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-simple' }));
      projectTypeQuery.getType.mockImplementation((id: string) =>
        Promise.resolve(id === 'proj-agile' ? 'agile' : 'simple'),
      );

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-agile',
      });

      expect(result.task.projectId).toBe('proj-agile');
    });

    it('не проверяет тип проекта, если projectId не меняется', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-agile' }));
      projectTypeQuery.getType.mockResolvedValue('agile');

      const result = await service.update(1, 'task-1', {
        title: 'Новое название',
      });

      expect(projectTypeQuery.getType).not.toHaveBeenCalled();
      expect(result.task.title).toBe('Новое название');
    });

    it('groupId своей группы — сохраняется', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', groupId: null }),
      );
      boardGroupQuery.getProjectId.mockResolvedValue('proj-1');

      const result = await service.update(1, 'task-1', {
        groupId: 'group-1',
      });

      expect(boardGroupQuery.getProjectId).toHaveBeenCalledWith('group-1');
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ groupId: 'group-1' }),
      );
      expect(result.task.groupId).toBe('group-1');
    });

    it('бросает BadRequestException при группе чужого проекта', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', groupId: null }),
      );
      boardGroupQuery.getProjectId.mockResolvedValue('proj-2');

      await expect(
        service.update(1, 'task-1', { groupId: 'group-1' }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('groupId: null — группа снята', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', groupId: 'group-1' }),
      );

      const result = await service.update(1, 'task-1', { groupId: null });

      expect(boardGroupQuery.getProjectId).not.toHaveBeenCalled();
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ groupId: null }),
      );
      expect(result.task.groupId).toBeNull();
    });

    it('смена проекта без groupId — группа обнуляется (как раньше)', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', groupId: 'group-1' }),
      );

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-2',
      });

      expect(boardGroupQuery.getProjectId).not.toHaveBeenCalled();
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-2', groupId: null }),
      );
      expect(result.task.groupId).toBeNull();
    });

    it('смена проекта с groupId группы целевого проекта — сохраняется', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', groupId: 'group-old' }),
      );
      boardGroupQuery.getProjectId.mockResolvedValue('proj-2');

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-2',
        groupId: 'group-2',
      });

      expect(boardGroupQuery.getProjectId).toHaveBeenCalledWith('group-2');
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-2', groupId: 'group-2' }),
      );
      expect(result.task.groupId).toBe('group-2');
    });
  });

  describe('update — sprintId', () => {
    it('спринт своего проекта — сохраняется, колонка берётся первая', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', columnId: null }),
      );
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-1',
        status: 'planned',
      });
      sprintQuery.firstColumnId.mockResolvedValue('col-first');

      const result = await service.update(1, 'task-1', {
        sprintId: 'sprint-1',
      });

      expect(sprintQuery.firstColumnId).toHaveBeenCalledWith('proj-1');
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          sprintId: 'sprint-1',
          columnId: 'col-first',
        }),
      );
      expect(result.task.sprintId).toBe('sprint-1');
    });

    it('заданная колонка задачи не трогается', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', columnId: 'col-2' }),
      );
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-1',
        status: 'active',
      });

      const result = await service.update(1, 'task-1', {
        sprintId: 'sprint-1',
      });

      expect(sprintQuery.firstColumnId).not.toHaveBeenCalled();
      expect(result.task.columnId).toBe('col-2');
    });

    it('повторная отправка текущего закрытого спринта не отклоняется', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          projectId: 'proj-1',
          columnId: 'col-2',
          sprintId: 'sprint-closed',
        }),
      );
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-1',
        status: 'closed',
      });

      const result = await service.update(1, 'task-1', {
        sprintId: 'sprint-closed',
        title: 'Новое название',
      });

      expect(sprintQuery.getSprint).not.toHaveBeenCalled();
      expect(result.task.sprintId).toBe('sprint-closed');
    });

    it('при смене проекта колонка старого проекта сбрасывается и берётся первая колонка нового', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', columnId: 'col-old', sprintId: null }),
      );
      projectTypeQuery.getType.mockResolvedValue('agile');
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-2',
        status: 'active',
      });
      sprintQuery.firstColumnId.mockResolvedValue('col-new-first');

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-2',
        sprintId: 'sprint-2',
      });

      expect(sprintQuery.firstColumnId).toHaveBeenCalledWith('proj-2');
      expect(result.task.columnId).toBe('col-new-first');
    });

    it('спринт чужого проекта даёт 400 без записи', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-1' }));
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-2',
        status: 'planned',
      });

      await expect(
        service.update(1, 'task-1', { sprintId: 'sprint-1' }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('несуществующий спринт даёт 400 без записи', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-1' }));
      sprintQuery.getSprint.mockResolvedValue(null);

      await expect(
        service.update(1, 'task-1', { sprintId: 'sprint-1' }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('закрытый спринт даёт 400 без записи', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-1' }));
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-1',
        status: 'closed',
      });

      await expect(
        service.update(1, 'task-1', { sprintId: 'sprint-1' }),
      ).rejects.toThrow('Cannot assign a task to a closed sprint');
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('sprintId без проекта у задачи даёт 400 без записи', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: null }));

      await expect(
        service.update(1, 'task-1', { sprintId: 'sprint-1' }),
      ).rejects.toThrow('Cannot assign a sprint to a task without a project');
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('sprintId: null — задача уходит в бэклог, колонка сохраняется', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          projectId: 'proj-1',
          columnId: 'col-2',
          sprintId: 'sprint-1',
        }),
      );

      const result = await service.update(1, 'task-1', { sprintId: null });

      expect(sprintQuery.getSprint).not.toHaveBeenCalled();
      expect(sprintQuery.firstColumnId).not.toHaveBeenCalled();
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ sprintId: null, columnId: 'col-2' }),
      );
      expect(result.task.sprintId).toBeNull();
    });

    it('смена проекта без sprintId — спринт обнуляется', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', sprintId: 'sprint-1' }),
      );

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-2',
      });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-2', sprintId: null }),
      );
      expect(result.task.sprintId).toBeNull();
    });

    it('смена проекта со спринтом целевого проекта — сохраняется', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', sprintId: 'sprint-old' }),
      );
      sprintQuery.getSprint.mockResolvedValue({
        projectId: 'proj-2',
        status: 'planned',
      });

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-2',
        sprintId: 'sprint-2',
      });

      expect(sprintQuery.getSprint).toHaveBeenCalledWith('sprint-2');
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-2', sprintId: 'sprint-2' }),
      );
      expect(result.task.sprintId).toBe('sprint-2');
    });
  });

  describe('update — releaseId', () => {
    it('релиз своего проекта — сохраняется', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-1' }));
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-1',
        status: 'planned',
      });

      const result = await service.update(1, 'task-1', {
        releaseId: 'release-1',
      });

      expect(releaseQuery.getRelease).toHaveBeenCalledWith('release-1');
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ releaseId: 'release-1' }),
      );
      expect(result.task.releaseId).toBe('release-1');
    });

    it('релиз чужого проекта даёт 400 без записи', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-1' }));
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-2',
        status: 'planned',
      });

      await expect(
        service.update(1, 'task-1', { releaseId: 'release-1' }),
      ).rejects.toThrow('Release does not belong to the task project');
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('несуществующий релиз даёт 400 без записи', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-1' }));
      releaseQuery.getRelease.mockResolvedValue(null);

      await expect(
        service.update(1, 'task-1', { releaseId: 'release-1' }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('выпущенный релиз даёт 400 без записи', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-1' }));
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-1',
        status: 'released',
      });

      await expect(
        service.update(1, 'task-1', { releaseId: 'release-1' }),
      ).rejects.toThrow('Cannot assign a task to a released release');
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('releaseId без проекта у задачи даёт 400 без записи', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: null }));

      await expect(
        service.update(1, 'task-1', { releaseId: 'release-1' }),
      ).rejects.toThrow('Release does not belong to the task project');
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('повторная отправка текущего выпущенного релиза не отклоняется', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', releaseId: 'release-done' }),
      );
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-1',
        status: 'released',
      });

      const result = await service.update(1, 'task-1', {
        releaseId: 'release-done',
        title: 'Новое название',
      });

      expect(releaseQuery.getRelease).not.toHaveBeenCalled();
      expect(result.task.releaseId).toBe('release-done');
    });

    it('releaseId: null снимает релиз без проверок', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', releaseId: 'release-1' }),
      );

      const result = await service.update(1, 'task-1', { releaseId: null });

      expect(releaseQuery.getRelease).not.toHaveBeenCalled();
      expect(result.task.releaseId).toBeNull();
    });

    it('смена проекта без releaseId — релиз обнуляется', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', releaseId: 'release-1' }),
      );

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-2',
      });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-2', releaseId: null }),
      );
      expect(result.task.releaseId).toBeNull();
    });

    it('смена проекта с релизом целевого проекта — сохраняется', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', releaseId: 'release-old' }),
      );
      releaseQuery.getRelease.mockResolvedValue({
        projectId: 'proj-2',
        status: 'planned',
      });

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-2',
        releaseId: 'release-2',
      });

      expect(releaseQuery.getRelease).toHaveBeenCalledWith('release-2');
      expect(result.task.releaseId).toBe('release-2');
    });
  });

  describe('moveToInbox', () => {
    // Тот же случай, что и смена projectId в update: задача уезжает из
    // проекта, а groupId указывает на группу этого проекта. Триггер
    // trg_task_group_same_project отклонит такую запись, и клиент получит
    // 500 вместо переноса в Inbox.
    it('обнуляет groupId вместе с projectId и columnId', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          projectId: 'proj-1',
          columnId: 'col-1',
          groupId: 'group-1',
        }),
      );
      await service.moveToInbox(1, 'task-1', { order: 0 });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: null,
          columnId: null,
          groupId: null,
        }),
      );
    });

    it('обнуляет sprintId вместе с projectId', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', sprintId: 'sprint-1' }),
      );

      await service.moveToInbox(1, 'task-1', { order: 0 });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: null, sprintId: null }),
      );
    });

    it('обнуляет releaseId вместе с projectId', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', releaseId: 'release-1' }),
      );

      await service.moveToInbox(1, 'task-1', { order: 0 });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: null, releaseId: null }),
      );
    });

    it('бросает BadRequestException при переносе задачи из agile-проекта', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-agile' }));
      projectTypeQuery.getType.mockResolvedValue('agile');

      await expect(
        service.moveToInbox(1, 'task-1', { order: 0 }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('разрешает перенос во Входящие из обычного проекта', async () => {
      repo.findById.mockResolvedValue(makeTask({ projectId: 'proj-simple' }));
      projectTypeQuery.getType.mockResolvedValue('simple');

      const result = await service.moveToInbox(1, 'task-1', { order: 0 });

      expect(result.projectId).toBeNull();
    });
  });

  describe('update — reschedule recurring dueDate', () => {
    const monday = new Date('2026-04-06T10:00:00.000Z');
    const wednesday = new Date('2026-04-08T15:00:00.000Z');
    const weekly: RecurrenceRule = { frequency: 'weekly', interval: 1 };

    it('default scope this: sets anchor to old dueDate', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          recurrence: weekly,
          dueDate: monday,
          recurrenceAnchorDate: null,
        }),
      );

      const result = await service.update(1, 'task-1', {
        dueDate: wednesday.toISOString(),
      });

      expect(result.task.dueDate).toEqual(wednesday);
      expect(result.task.recurrenceAnchorDate).toEqual(monday);
    });

    it('повторный this не перезаписывает якорь', async () => {
      const friday = new Date('2026-04-10T12:00:00.000Z');
      repo.findById.mockResolvedValue(
        makeTask({
          recurrence: weekly,
          dueDate: wednesday,
          recurrenceAnchorDate: monday,
        }),
      );

      const result = await service.update(1, 'task-1', {
        dueDate: friday.toISOString(),
        rescheduleScope: 'this',
      });

      expect(result.task.dueDate).toEqual(friday);
      expect(result.task.recurrenceAnchorDate).toEqual(monday);
    });

    it('subsequent: dueDate новый, якорь сброшен', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          recurrence: weekly,
          dueDate: wednesday,
          recurrenceAnchorDate: monday,
        }),
      );

      const result = await service.update(1, 'task-1', {
        dueDate: wednesday.toISOString(),
        rescheduleScope: 'subsequent',
      });

      expect(result.task.dueDate).toEqual(wednesday);
      expect(result.task.recurrenceAnchorDate).toBeNull();
    });

    it('subsequent с dueDate: daysOfWeek сдвигается на новый день', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [1] },
          dueDate: monday,
          recurrenceAnchorDate: null,
        }),
      );

      const result = await service.update(1, 'task-1', {
        dueDate: wednesday.toISOString(),
        rescheduleScope: 'subsequent',
      });

      expect(result.task.recurrenceAnchorDate).toBeNull();
      expect(result.task.recurrence).toEqual(
        expect.objectContaining({ daysOfWeek: [3] }),
      );
    });

    it('subsequent без dueDate: только сбрасывает якорь', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          recurrence: weekly,
          dueDate: wednesday,
          recurrenceAnchorDate: monday,
        }),
      );

      const result = await service.update(1, 'task-1', {
        rescheduleScope: 'subsequent',
      });

      expect(result.task.dueDate).toEqual(wednesday);
      expect(result.task.recurrenceAnchorDate).toBeNull();
    });

    it('subsequent без dueDate: daysOfWeek сдвигается с якоря на dueDate', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [1] },
          dueDate: wednesday,
          recurrenceAnchorDate: monday,
        }),
      );

      const result = await service.update(1, 'task-1', {
        rescheduleScope: 'subsequent',
      });

      expect(result.task.recurrenceAnchorDate).toBeNull();
      expect(result.task.recurrence).toEqual(
        expect.objectContaining({ daysOfWeek: [3] }),
      );
    });

    it('reschedule auto-created курсора не сбрасывает isAutoCreated', async () => {
      repo.findById.mockResolvedValue(
        makeTask({
          recurrence: weekly,
          dueDate: monday,
          recurringParentId: 'root-1',
          isAutoCreated: true,
        }),
      );

      const thisOnly = await service.update(1, 'task-1', {
        dueDate: wednesday.toISOString(),
        rescheduleScope: 'this',
      });
      expect(thisOnly.task.isAutoCreated).toBe(true);

      repo.findById.mockResolvedValue(thisOnly.task);
      const subsequent = await service.update(1, 'task-1', {
        rescheduleScope: 'subsequent',
      });
      expect(subsequent.task.isAutoCreated).toBe(true);
    });

    it('non-recurring PATCH dueDate не ставит якорь', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ recurrence: null, dueDate: monday }),
      );

      const result = await service.update(1, 'task-1', {
        dueDate: wednesday.toISOString(),
      });

      expect(result.task.dueDate).toEqual(wednesday);
      expect(result.task.recurrenceAnchorDate).toBeNull();
    });
  });

  describe('materializeOccurrence', () => {
    const weekly: RecurrenceRule = { frequency: 'weekly', interval: 1 };
    const monday = new Date('2026-04-06T10:00:00.000Z');
    const nextMonday = new Date('2026-04-13T10:00:00.000Z');

    it('создаёт инстанс на слоте серии с isAutoCreated=false', async () => {
      const source = makeTask({
        id: 'root-1',
        recurrence: weekly,
        dueDate: monday,
        completed: false,
      });
      repo.findById.mockResolvedValue(source);
      repo.findByParentId.mockResolvedValue([source]);

      const result = await service.materializeOccurrence(1, 'root-1', {
        occurrenceDate: nextMonday.toISOString(),
      });

      expect(repo.create).toHaveBeenCalledTimes(1);
      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.dueDate).toEqual(nextMonday);
      expect(arg.isAutoCreated).toBe(false);
      expect(arg.recurringParentId).toBe('root-1');
      expect(arg.recurrenceAnchorDate).toBeNull();
      expect(result).toBeDefined();
    });

    it('completed root: проявляет слот по сетке первой машины', async () => {
      const source = makeTask({
        id: 'root-1',
        recurrence: weekly,
        dueDate: monday,
        completed: true,
        recurringCompletedCount: 1,
      });
      repo.findById.mockResolvedValue(source);
      repo.findByParentId.mockResolvedValue([]);

      await service.materializeOccurrence(1, 'root-1', {
        occurrenceDate: nextMonday.toISOString(),
      });

      expect(repo.create).toHaveBeenCalledTimes(1);
      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.dueDate).toEqual(nextMonday);
      expect(arg.isAutoCreated).toBe(false);
      expect(arg.recurringParentId).toBe('root-1');
    });

    it('повтор того же дня → 400', async () => {
      const source = makeTask({
        id: 'root-1',
        recurrence: weekly,
        dueDate: monday,
      });
      const existing = makeTask({
        id: 'mat-1',
        recurringParentId: 'root-1',
        recurrence: weekly,
        dueDate: nextMonday,
      });
      repo.findById.mockResolvedValue(source);
      repo.findByParentId.mockResolvedValue([source, existing]);

      await expect(
        service.materializeOccurrence(1, 'root-1', {
          occurrenceDate: nextMonday.toISOString(),
        }),
      ).rejects.toThrow(BadRequestException);
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('день не на сетке серии → 400', async () => {
      const source = makeTask({
        id: 'root-1',
        recurrence: weekly,
        dueDate: monday,
      });
      repo.findById.mockResolvedValue(source);
      repo.findByParentId.mockResolvedValue([source]);

      await expect(
        service.materializeOccurrence(1, 'root-1', {
          occurrenceDate: new Date('2026-04-08T10:00:00.000Z').toISOString(),
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('updatePomodoroConfig', () => {
    it('обновляет конфиг при существующем', async () => {
      const config = makePomodoroConfig();
      repo.findById.mockResolvedValue(makeTask({ pomodoroConfig: config }));

      const result = await service.updatePomodoroConfig(1, 'task-1', {
        pomodoroCount: 8,
        pomodoroDuration: 50,
      });

      expect(repo.updatePomodoroConfig).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'task-1' }),
        { pomodoroCount: 8, pomodoroDuration: 50 },
      );
      expect(result.pomodoroConfig).toEqual(
        expect.objectContaining({
          pomodoroCount: 8,
          pomodoroDuration: 50,
        }),
      );
    });

    it('удаляет конфиг при null', async () => {
      const config = makePomodoroConfig();
      repo.findById.mockResolvedValue(makeTask({ pomodoroConfig: config }));

      const result = await service.updatePomodoroConfig(1, 'task-1', null);

      expect(repo.updatePomodoroConfig).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'task-1' }),
        null,
      );
      expect(result.pomodoroConfig).toBeNull();
    });

    it('создаёт конфиг если его не было', async () => {
      repo.findById.mockResolvedValue(makeTask({ pomodoroConfig: null }));

      const result = await service.updatePomodoroConfig(1, 'task-1', {
        pomodoroCount: 2,
      });

      expect(repo.updatePomodoroConfig).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'task-1', pomodoroConfig: null }),
        { pomodoroCount: 2 },
      );
      expect(result.pomodoroConfig).toEqual(
        expect.objectContaining({ pomodoroCount: 2 }),
      );
    });

    it('бросает NotFoundException для несуществующей задачи', async () => {
      repo.findById.mockResolvedValue(null);

      await expect(
        service.updatePomodoroConfig(1, 'nope', { pomodoroCount: 4 }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('incrementPomodoro', () => {
    it('вызывает increment с проверкой ownership', async () => {
      repo.findById.mockResolvedValue(makeTask());

      await service.incrementPomodoro(1, 'task-1', 1.0);

      expect(repo.findById).toHaveBeenCalledWith('task-1', 1);
      expect(repo.incrementPomodoroCompleted).toHaveBeenCalledWith(
        'task-1',
        1.0,
      );
    });

    it('передаёт дробные значения', async () => {
      repo.findById.mockResolvedValue(makeTask());

      await service.incrementPomodoro(1, 'task-1', 0.6);

      expect(repo.incrementPomodoroCompleted).toHaveBeenCalledWith(
        'task-1',
        0.6,
      );
    });

    it('бросает NotFoundException если задача не найдена', async () => {
      repo.findById.mockResolvedValue(null);

      await expect(service.incrementPomodoro(1, 'nope', 1)).rejects.toThrow(
        NotFoundException,
      );
    });

    // findById is read twice (before/after the increment); a third read happens
    // inside update() when the task auto-completes.
    const seedIncrement = (before: Task, after: Task) => {
      repo.findById
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce(after)
        .mockResolvedValue(after);
    };

    const pomodoroTask = (
      pomodoroCompleted: number,
      overrides: Partial<Task> = {},
    ) =>
      makeTask({
        pomodoroConfig: makePomodoroConfig({
          pomodoroCount: 4,
          pomodoroCompleted,
        }),
        ...overrides,
      });

    it('пересечение порога закрывает задачу', async () => {
      seedIncrement(pomodoroTask(3), pomodoroTask(4));

      const result = await service.incrementPomodoro(1, 'task-1', 1);

      expect(result.task.completed).toBe(true);
      expect(repo.save).toHaveBeenCalled();
    });

    it('порог не достигнут — возвращает свежий счётчик, не закрывая задачу', async () => {
      seedIncrement(pomodoroTask(3), pomodoroTask(3.6));

      const result = await service.incrementPomodoro(1, 'task-1', 0.6);

      expect(result.task.completed).toBe(false);
      expect(result.task.pomodoroConfig?.pomodoroCompleted).toBe(3.6);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('уже выполненная задача не закрывается повторно', async () => {
      seedIncrement(
        pomodoroTask(3, { completed: true }),
        pomodoroTask(4, { completed: true }),
      );

      await service.incrementPomodoro(1, 'task-1', 1);

      expect(repo.save).not.toHaveBeenCalled();
    });

    it('overdue задача не закрывается и не бросает', async () => {
      seedIncrement(
        pomodoroTask(3, { isOverdue: true }),
        pomodoroTask(4, { isOverdue: true }),
      );

      const result = await service.incrementPomodoro(1, 'task-1', 1);

      expect(result.task.completed).toBe(false);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('задача без pomodoroConfig не закрывается', async () => {
      seedIncrement(makeTask(), makeTask());

      const result = await service.incrementPomodoro(1, 'task-1', 1);

      expect(result.task.completed).toBe(false);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('recurring задача при пересечении порога порождает следующий instance', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-04-05T10:00:00.000Z'));

      const recurring = (pomodoroCompleted: number) =>
        pomodoroTask(pomodoroCompleted, {
          id: 'root-1',
          recurrence: { frequency: 'daily', interval: 1 } as RecurrenceRule,
          dueDate: new Date('2026-04-05T10:00:00.000Z'),
          recurringParentId: null,
          recurringCompletedCount: 0,
        });
      seedIncrement(recurring(3), recurring(4));

      const result = await service.incrementPomodoro(1, 'root-1', 1);

      expect(result.task.completed).toBe(true);
      expect(repo.create).toHaveBeenCalledTimes(1);
      const instanceArg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(instanceArg.recurringParentId).toBe('root-1');
      expect(instanceArg.pomodoroConfig?.pomodoroCompleted).toBe(0);
      expect(result.nextInstance).toBeDefined();

      jest.useRealTimers();
    });
  });

  describe('delete', () => {
    it('вызывает repo.delete', async () => {
      await service.delete(1, 'task-1');
      expect(repo.delete).toHaveBeenCalledWith('task-1', 1);
    });
  });

  // ── Recurring tasks ──────────────────────────────────────────────

  const dailyRule: RecurrenceRule = { frequency: 'daily', interval: 1 };

  describe('create — recurring задача', () => {
    it('создаёт задачу с recurrence полем', async () => {
      await service.create(1, {
        title: 'Recurring',
        dueDate: '2026-04-05T10:00:00.000Z',
        recurrence: dailyRule,
      });

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.recurrence).toEqual(dailyRule);
    });

    it('recurringParentId = null для новой задачи (она — корень)', async () => {
      await service.create(1, {
        title: 'Recurring',
        dueDate: '2026-04-05T10:00:00.000Z',
        recurrence: dailyRule,
      });

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.recurringParentId).toBeUndefined();
    });
  });

  describe('update — завершение recurring задачи', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-04-05T10:00:00.000Z'));
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    const rootTask = () =>
      makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        dueDate: new Date('2026-04-05T10:00:00.000Z'),
        completed: false,
        recurringParentId: null,
        recurringCompletedCount: 0,
      });

    it('completed=true + recurrence -> создаёт новый instance с новым dueDate', async () => {
      const task = rootTask();
      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      const result = await service.update(1, 'root-1', { completed: true });

      expect(repo.create).toHaveBeenCalledTimes(1);
      const instanceArg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(instanceArg.dueDate).toEqual(new Date('2026-04-06T10:00:00.000Z'));
      expect(result.task.completed).toBe(true);
    });

    it('новый instance имеет recurringParentId = id корня', async () => {
      const task = rootTask();
      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      await service.update(1, 'root-1', { completed: true });

      const instanceArg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(instanceArg.recurringParentId).toBe('root-1');
    });

    it('новый instance имеет completed=false и isAutoCreated=true', async () => {
      const task = rootTask();
      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      await service.update(1, 'root-1', { completed: true });

      const instanceArg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(instanceArg.completed).toBe(false);
      expect(instanceArg.isAutoCreated).toBe(true);
    });

    it('recurringCompletedCount инкрементирован на ROOT задаче', async () => {
      const task = rootTask();
      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      await service.update(1, 'root-1', { completed: true });

      // save is called for the task with incremented count
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ recurringCompletedCount: 1 }),
      );
    });

    it('возвращает { task, nextInstance }', async () => {
      const task = rootTask();
      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      const result = await service.update(1, 'root-1', { completed: true });

      expect(result.task).toBeDefined();
      expect(result.nextInstance).toBeDefined();
    });

    it('instance задача: инкрементирует count на ROOT, не на instance', async () => {
      const root = rootTask();
      root.recurringCompletedCount = 2;

      const instance = makeTask({
        id: 'inst-1',
        recurrence: dailyRule,
        dueDate: new Date('2026-04-07T10:00:00.000Z'),
        completed: false,
        recurringParentId: 'root-1',
        recurringCompletedCount: 0,
      });

      repo.findById
        .mockResolvedValueOnce(instance) // find the instance being updated
        .mockResolvedValueOnce(root); // find the root for count update
      repo.findByParentId.mockResolvedValue([instance]);

      await service.update(1, 'inst-1', { completed: true });

      // Root's count should be saved as 3
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'root-1', recurringCompletedCount: 3 }),
      );
    });

    it('завершение задачи с dueDate в прошлом → next instance landing на сегодня', async () => {
      jest.setSystemTime(new Date('2026-04-29T10:00:00.000Z'));
      const task = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        dueDate: new Date('2026-04-05T10:00:00.000Z'), // 24 days in the past
        completed: false,
        recurringParentId: null,
        recurringCompletedCount: 0,
      });
      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      await service.update(1, 'root-1', { completed: true });

      const instanceArg = repo.create.mock.calls[0][0] as Partial<Task>;
      // For UTC user (default in spec mocks), startOfTodayLocal = 2026-04-29T00:00:00Z;
      // currentDue=April 5 10:00, daily rule → first valid >= April 29 00:00 is April 29 10:00.
      expect(instanceArg.dueDate).toEqual(new Date('2026-04-29T10:00:00.000Z'));
    });

    it('complete после this-only: next instance от якоря, не от сдвинутого dueDate', async () => {
      jest.setSystemTime(new Date('2026-04-08T15:00:00.000Z'));
      const task = makeTask({
        id: 'root-1',
        recurrence: { frequency: 'weekly', interval: 1 },
        dueDate: new Date('2026-04-08T15:00:00.000Z'),
        recurrenceAnchorDate: new Date('2026-04-06T10:00:00.000Z'),
        completed: false,
        recurringParentId: null,
        recurringCompletedCount: 0,
      });
      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      await service.update(1, 'root-1', { completed: true });

      const instanceArg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(instanceArg.dueDate).toEqual(new Date('2026-04-13T10:00:00.000Z'));
      expect(instanceArg.recurrenceAnchorDate).toBeNull();
    });

    it('complete после subsequent: next по новой сетке, не по исходной', async () => {
      jest.setSystemTime(new Date('2026-04-08T15:00:00.000Z'));
      const task = makeTask({
        id: 'inst-1',
        recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [3] },
        dueDate: new Date('2026-04-08T15:00:00.000Z'),
        recurrenceAnchorDate: null,
        completed: false,
        recurringParentId: 'root-1',
        isAutoCreated: false,
        recurringCompletedCount: 0,
      });
      const root = makeTask({
        id: 'root-1',
        recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [1] },
        dueDate: new Date('2026-04-06T10:00:00.000Z'),
        completed: true,
        recurringCompletedCount: 1,
      });
      repo.findById.mockResolvedValueOnce(task).mockResolvedValueOnce(root);
      repo.findByParentId.mockResolvedValue([task]);

      await service.update(1, 'inst-1', { completed: true });

      const instanceArg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(instanceArg.dueDate).toEqual(new Date('2026-04-15T15:00:00.000Z'));
      expect(instanceArg.recurrence).toEqual(
        expect.objectContaining({ daysOfWeek: [3] }),
      );
    });

    it('complete когда следующий слот проявлен: не create, count++, return occupying', async () => {
      const task = rootTask();
      const occupying = makeTask({
        id: 'mat-1',
        recurringParentId: 'root-1',
        dueDate: new Date('2026-04-06T10:00:00.000Z'),
        recurrence: dailyRule,
        isAutoCreated: false,
        completed: false,
      });
      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task, occupying]);

      const result = await service.update(1, 'root-1', { completed: true });

      expect(repo.create).not.toHaveBeenCalled();
      expect(result.nextInstance).toEqual(occupying);
      expect(result.task.recurringCompletedCount).toBe(1);
    });
  });

  describe('update — идемпотентность complete', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-04-05T10:00:00.000Z'));
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('повторный complete: findUncompletedInSeries находит существующий -> не создаёт дубликат', async () => {
      const task = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        dueDate: new Date('2026-04-05T10:00:00.000Z'),
        completed: false,
        recurringParentId: null,
      });
      const existingNext = makeTask({
        id: 'inst-1',
        recurringParentId: 'root-1',
        recurrence: dailyRule,
        completed: false,
        dueDate: new Date('2026-04-06T10:00:00.000Z'),
        isAutoCreated: true,
      });

      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task, existingNext]);

      const result = await service.update(1, 'root-1', { completed: true });

      expect(repo.create).not.toHaveBeenCalled();
      expect(result.nextInstance).toEqual(existingNext);
      expect(result.task.recurringCompletedCount).toBe(0);
    });
  });

  describe('update — uncomplete recurring задачи (disconnect-семантика)', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-04-05T10:00:00.000Z'));
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('X — root + N (autoCreated) -> X отключён, N повышен до root, count = X.count - 1', async () => {
      const task = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        completed: true,
        recurringParentId: null,
        recurringCompletedCount: 3,
      });
      const nextInstance = makeTask({
        id: 'inst-1',
        recurrence: dailyRule,
        recurringParentId: 'root-1',
        completed: false,
        isAutoCreated: true,
      });

      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([nextInstance]);

      const result = await service.update(1, 'root-1', { completed: false });

      // X disconnected
      expect(result.task.recurrence).toBeNull();
      expect(result.task.recurringParentId).toBeNull();
      expect(result.task.recurringCompletedCount).toBe(0);
      expect(result.task.isAutoCreated).toBe(false);
      expect(result.task.completed).toBe(false);

      // N promoted
      expect(result.nextInstance).toBeDefined();
      expect(result.nextInstance!.id).toBe('inst-1');
      expect(result.nextInstance!.recurringParentId).toBeNull();
      expect(result.nextInstance!.recurringCompletedCount).toBe(2);
      expect(result.nextInstance!.isAutoCreated).toBe(false);

      // No deletion
      expect(repo.delete).not.toHaveBeenCalled();
    });

    it('X — root + N (user-modified) -> N всё равно повышен до root', async () => {
      const task = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        completed: true,
        recurringParentId: null,
        recurringCompletedCount: 1,
      });
      const nextInstance = makeTask({
        id: 'inst-1',
        recurrence: dailyRule,
        recurringParentId: 'root-1',
        completed: false,
        isAutoCreated: false,
      });

      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([nextInstance]);

      const result = await service.update(1, 'root-1', { completed: false });

      expect(result.task.recurrence).toBeNull();
      expect(result.nextInstance).toBeDefined();
      expect(result.nextInstance!.recurringParentId).toBeNull();
      expect(result.nextInstance!.recurringCompletedCount).toBe(0);
      expect(repo.delete).not.toHaveBeenCalled();
    });

    it('X — root, N нет -> X отключён, series мертв', async () => {
      const task = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        completed: true,
        recurringParentId: null,
        recurringCompletedCount: 1,
      });

      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([]);

      const result = await service.update(1, 'root-1', { completed: false });

      expect(result.task.recurrence).toBeNull();
      expect(result.task.recurringParentId).toBeNull();
      expect(result.task.recurringCompletedCount).toBe(0);
      expect(result.task.completed).toBe(false);
      expect(result.nextInstance).toBeUndefined();
      expect(repo.delete).not.toHaveBeenCalled();
    });

    it('X — instance + N -> X отключён, root.count декрементится, N не трогаем', async () => {
      const root = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        completed: false,
        recurringParentId: null,
        recurringCompletedCount: 2,
      });
      const task = makeTask({
        id: 'inst-1',
        recurrence: dailyRule,
        completed: true,
        recurringParentId: 'root-1',
        recurringCompletedCount: 0,
        isAutoCreated: false,
      });
      const nextInstance = makeTask({
        id: 'inst-2',
        recurrence: dailyRule,
        recurringParentId: 'root-1',
        completed: false,
        isAutoCreated: true,
      });

      repo.findById
        .mockResolvedValueOnce(task) // initial findById in update()
        .mockResolvedValueOnce(root); // findById for root in uncompleteRecurringTask
      repo.findByParentId.mockResolvedValue([nextInstance]);

      const result = await service.update(1, 'inst-1', { completed: false });

      // X disconnected
      expect(result.task.recurrence).toBeNull();
      expect(result.task.recurringParentId).toBeNull();
      expect(result.task.completed).toBe(false);

      // Root's count decremented
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'root-1', recurringCompletedCount: 1 }),
      );

      // N untouched (not promoted, not saved with new parent)
      expect(repo.save).not.toHaveBeenCalledWith(
        expect.objectContaining({ id: 'inst-2', recurringParentId: null }),
      );
      expect(repo.delete).not.toHaveBeenCalled();
      expect(result.nextInstance).toBeUndefined();
    });

    it('X — instance, N нет -> X отключён, root.count декрементится', async () => {
      const root = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        completed: false,
        recurringParentId: null,
        recurringCompletedCount: 1,
      });
      const task = makeTask({
        id: 'inst-1',
        recurrence: dailyRule,
        completed: true,
        recurringParentId: 'root-1',
        isAutoCreated: false,
      });

      repo.findById.mockResolvedValueOnce(task).mockResolvedValueOnce(root);
      repo.findByParentId.mockResolvedValue([]);

      const result = await service.update(1, 'inst-1', { completed: false });

      expect(result.task.recurrence).toBeNull();
      expect(result.task.recurringParentId).toBeNull();
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'root-1', recurringCompletedCount: 0 }),
      );
      expect(result.nextInstance).toBeUndefined();
    });

    it('счётчик не уходит в минус (X.count=0)', async () => {
      const task = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        completed: true,
        recurringParentId: null,
        recurringCompletedCount: 0,
      });
      const nextInstance = makeTask({
        id: 'inst-1',
        recurrence: dailyRule,
        recurringParentId: 'root-1',
        completed: false,
        isAutoCreated: true,
      });

      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([nextInstance]);

      const result = await service.update(1, 'root-1', { completed: false });

      expect(result.nextInstance!.recurringCompletedCount).toBe(0);
    });
  });

  describe('update — окончание серии', () => {
    it('endCount достигнут -> задача completed=true, nextInstance не создаётся', async () => {
      const task = makeTask({
        id: 'root-1',
        recurrence: { frequency: 'daily', interval: 1, endCount: 3 },
        dueDate: new Date('2026-04-05T10:00:00.000Z'),
        completed: false,
        recurringParentId: null,
        recurringCompletedCount: 2,
      });

      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      const result = await service.update(1, 'root-1', { completed: true });

      expect(repo.create).not.toHaveBeenCalled();
      expect(result.task.completed).toBe(true);
      expect(result.nextInstance).toBeUndefined();
    });

    it('endDate пройдена -> nextInstance не создаётся', async () => {
      const task = makeTask({
        id: 'root-1',
        recurrence: {
          frequency: 'daily',
          interval: 1,
          endDate: '2026-04-05T00:00:00.000Z',
        },
        dueDate: new Date('2026-04-05T10:00:00.000Z'),
        completed: false,
        recurringParentId: null,
      });

      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      const result = await service.update(1, 'root-1', { completed: true });

      expect(repo.create).not.toHaveBeenCalled();
      expect(result.nextInstance).toBeUndefined();
    });
  });

  describe('update — recurring негативные', () => {
    it('completed=true но нет recurrence -> обычное завершение, без instance', async () => {
      const task = makeTask({ id: 'task-1', completed: false });
      repo.findById.mockResolvedValue(task);

      const result = await service.update(1, 'task-1', { completed: true });

      expect(repo.create).not.toHaveBeenCalled();
      expect(result.task.completed).toBe(true);
    });

    it('completed=true + recurrence но нет dueDate -> завершить без instance', async () => {
      const task = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        dueDate: null,
        completed: false,
      });

      repo.findById.mockResolvedValue(task);

      const result = await service.update(1, 'root-1', { completed: true });

      expect(repo.create).not.toHaveBeenCalled();
      expect(result.task.completed).toBe(true);
    });

    it('обычная задача (без recurrence) + completed=false -> просто uncomplete', async () => {
      const task = makeTask({ id: 'task-1', completed: true });
      repo.findById.mockResolvedValue(task);

      const result = await service.update(1, 'task-1', { completed: false });

      expect(repo.findByParentId).not.toHaveBeenCalled();
      expect(result.task.completed).toBe(false);
    });
  });

  describe('delete — recurring задача', () => {
    it('удаление корня -> сносит uncompleted семьи и чистит parentId', async () => {
      const task = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        recurringParentId: null,
      });
      const child = makeTask({
        id: 'inst-1',
        recurrence: dailyRule,
        recurringParentId: 'root-1',
      });

      repo.findById.mockResolvedValue(task);
      repo.findByParentId
        .mockResolvedValueOnce([task, child])
        .mockResolvedValueOnce([task]);

      await service.delete(1, 'root-1');

      expect(repo.deleteByParentId).toHaveBeenCalledWith('root-1', true);
      expect(repo.clearParentId).toHaveBeenCalledWith('root-1');
      expect(repo.delete).toHaveBeenCalledWith('root-1', 1);
    });

    it('удаление не-последнего instance -> только эта строка', async () => {
      const root = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        recurringParentId: null,
        completed: true,
      });
      const inst = makeTask({
        id: 'inst-1',
        recurrence: dailyRule,
        recurringParentId: 'root-1',
      });
      const other = makeTask({
        id: 'inst-2',
        recurrence: dailyRule,
        recurringParentId: 'root-1',
      });

      repo.findById.mockResolvedValue(inst);
      repo.findByParentId.mockResolvedValue([root, inst, other]);

      await service.delete(1, 'inst-1');

      expect(repo.deleteByParentId).not.toHaveBeenCalled();
      expect(repo.delete).toHaveBeenCalledWith('inst-1', 1);
    });

    it('удаление последнего live после completed root -> гасит recurrence у root', async () => {
      const root = makeTask({
        id: 'root-1',
        recurrence: dailyRule,
        recurringParentId: null,
        completed: true,
      });
      const inst = makeTask({
        id: 'inst-1',
        recurrence: dailyRule,
        recurringParentId: 'root-1',
      });

      repo.findById.mockResolvedValue(inst);
      repo.findByParentId
        .mockResolvedValueOnce([root, inst])
        .mockResolvedValueOnce([root]);

      const result = await service.delete(1, 'inst-1');

      expect(repo.deleteByParentId).toHaveBeenCalledWith('root-1', true);
      expect(repo.delete).not.toHaveBeenCalled();
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'root-1', recurrence: null }),
      );
      expect(result.deletedIds).toEqual(['inst-1']);
      expect(result.updated[0]).toEqual(
        expect.objectContaining({ id: 'root-1', recurrence: null }),
      );
    });

    it('удаление обычной задачи без recurrence -> НЕ вызывает deleteUncompletedInSeries', async () => {
      await service.delete(1, 'task-1');

      expect(repo.deleteByParentId).not.toHaveBeenCalled();
    });
  });

  describe('goal links', () => {
    it('getAll навешивает goalIds без дублей задач', async () => {
      const a = makeTask({ id: 'a', title: 'A' });
      const b = makeTask({ id: 'b', title: 'B' });
      repo.findAllByUser.mockResolvedValue([a, b]);
      linkPort.findGoalIdsByTaskIds.mockResolvedValue(
        new Map([
          ['a', [1, 2, 3]],
          ['b', []],
        ]),
      );

      const result = await service.getAll(1);

      expect(result).toHaveLength(2);
      expect(result[0].goalIds).toEqual([1, 2, 3]);
      expect(result[1].goalIds).toEqual([]);
      expect(linkPort.findGoalIdsByTaskIds).toHaveBeenCalledWith(1, ['a', 'b']);
    });

    it('replaceGoalLinks заменяет набор', async () => {
      repo.findById.mockResolvedValue(makeTask({ id: 'task-1' }));

      const result = await service.replaceGoalLinks(1, 'task-1', [2, 1, 2]);

      expect(linkPort.filterOwnedGoalIds).toHaveBeenCalledWith(1, [2, 1]);
      expect(linkPort.replaceGoalLinks).toHaveBeenCalledWith(
        1,
        'task-1',
        [2, 1],
      );
      expect(result).toEqual({ goalIds: [2, 1] });
    });

    it('replaceGoalLinks([]) снимает все связи', async () => {
      repo.findById.mockResolvedValue(makeTask({ id: 'task-1' }));

      const result = await service.replaceGoalLinks(1, 'task-1', []);

      expect(linkPort.replaceGoalLinks).toHaveBeenCalledWith(1, 'task-1', []);
      expect(result).toEqual({ goalIds: [] });
    });

    it('чужая цель → 404, replace не вызывается', async () => {
      repo.findById.mockResolvedValue(makeTask({ id: 'task-1' }));
      linkPort.filterOwnedGoalIds.mockResolvedValue([1]);

      await expect(
        service.replaceGoalLinks(1, 'task-1', [1, 99]),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(linkPort.replaceGoalLinks).not.toHaveBeenCalled();
    });

    it('виртуальный id → 400', async () => {
      await expect(
        service.replaceGoalLinks(1, 'task-1__virtual__123', [1]),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(linkPort.replaceGoalLinks).not.toHaveBeenCalled();
    });

    it('create с goalIds линкует после создания', async () => {
      const created = await service.create(1, {
        title: 'С целью',
        goalIds: [7],
      });

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg).not.toHaveProperty('goalIds');
      expect(linkPort.replaceGoalLinks).toHaveBeenCalledWith(
        1,
        created.id,
        [7],
      );
    });

    it('create с чужой целью не создаёт задачу', async () => {
      linkPort.filterOwnedGoalIds.mockResolvedValue([]);

      await expect(
        service.create(1, { title: 'Nope', goalIds: [99] }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('complete recurring копирует goal-links на новый инстанс', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-04-05T10:00:00.000Z'));
      const task = makeTask({
        id: 'root-1',
        recurrence: {
          frequency: 'daily',
          interval: 1,
        },
        dueDate: new Date('2026-04-05T10:00:00.000Z'),
        completed: false,
        recurringParentId: null,
        recurringCompletedCount: 0,
      });
      repo.findById.mockResolvedValue(task);
      repo.findByParentId.mockResolvedValue([task]);

      await service.update(1, 'root-1', { completed: true });

      expect(linkPort.copyGoalLinks).toHaveBeenCalledWith(
        1,
        'root-1',
        expect.any(String),
      );
      jest.useRealTimers();
    });

    it('listByGoal 404 если цель чужая', async () => {
      linkPort.filterOwnedGoalIds.mockResolvedValue([]);
      await expect(service.listByGoal(1, 99)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('replaceTaskLinksForGoal пустой набор снимает связи', async () => {
      const result = await service.replaceTaskLinksForGoal(1, 5, []);
      expect(linkPort.replaceTaskLinksForGoal).toHaveBeenCalledWith(1, 5, []);
      expect(result).toEqual({ taskIds: [] });
    });
  });

  describe('номера задач', () => {
    it('create в agile-проекте получает выданный номер', async () => {
      taskNumbers.allocate.mockResolvedValue(7);

      await service.create(1, { title: 'Задача', projectId: 'proj-agile' });

      expect(taskNumbers.allocate).toHaveBeenCalledWith('proj-agile');
      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.number).toBe(7);
    });

    it('create в обычном проекте получает number = null', async () => {
      taskNumbers.allocate.mockResolvedValue(null);

      await service.create(1, { title: 'Задача', projectId: 'proj-simple' });

      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.number).toBeNull();
    });

    it('create во Входящих запрашивает номер для null-проекта и получает null', async () => {
      await service.create(1, { title: 'Задача' });

      expect(taskNumbers.allocate).toHaveBeenCalledWith(null);
      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.number).toBeNull();
    });

    it('materializeOccurrence выдаёт экземпляру свой номер в проекте источника', async () => {
      const weekly: RecurrenceRule = { frequency: 'weekly', interval: 1 };
      const source = makeTask({
        id: 'root-1',
        projectId: 'proj-agile',
        number: 1,
        recurrence: weekly,
        dueDate: new Date('2026-04-06T10:00:00.000Z'),
      });
      repo.findById.mockResolvedValue(source);
      repo.findByParentId.mockResolvedValue([source]);
      taskNumbers.allocate.mockResolvedValue(5);

      await service.materializeOccurrence(1, 'root-1', {
        occurrenceDate: '2026-04-13T10:00:00.000Z',
      });

      expect(taskNumbers.allocate).toHaveBeenCalledWith('proj-agile');
      const arg = repo.create.mock.calls[0][0] as Partial<Task>;
      expect(arg.number).toBe(5);
    });

    it('завершение повторяющейся задачи создаёт следующий экземпляр со своим номером', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-04-05T10:00:00.000Z'));
      try {
        const task = makeTask({
          id: 'root-1',
          projectId: 'proj-agile',
          number: 1,
          recurrence: { frequency: 'daily', interval: 1 },
          dueDate: new Date('2026-04-05T10:00:00.000Z'),
        });
        repo.findById.mockResolvedValue(task);
        repo.findByParentId.mockResolvedValue([task]);
        taskNumbers.allocate.mockResolvedValue(2);

        await service.update(1, 'root-1', { completed: true });

        expect(taskNumbers.allocate).toHaveBeenCalledWith('proj-agile');
        const arg = repo.create.mock.calls[0][0] as Partial<Task>;
        expect(arg.number).toBe(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('update со сменой проекта выдаёт новый номер в целевом проекте до сохранения', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', number: null }),
      );
      taskNumbers.allocate.mockResolvedValue(3);

      const result = await service.update(1, 'task-1', {
        projectId: 'proj-agile',
      });

      expect(taskNumbers.allocate).toHaveBeenCalledWith('proj-agile');
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-agile', number: 3 }),
      );
      expect(result.task.number).toBe(3);
    });

    it('update с уходом из проекта во Входящие обнуляет номер', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-1', number: 4 }),
      );

      await service.update(1, 'task-1', { projectId: null });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: null, number: null }),
      );
    });

    it('update без смены проекта сохраняет номер и не выдаёт новый', async () => {
      repo.findById.mockResolvedValue(
        makeTask({ projectId: 'proj-agile', number: 4 }),
      );
      projectTypeQuery.getType.mockResolvedValue('agile');

      await service.update(1, 'task-1', {
        title: 'Новое',
        projectId: 'proj-agile',
      });

      expect(taskNumbers.allocate).not.toHaveBeenCalled();
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ number: 4 }),
      );
    });
  });
});
