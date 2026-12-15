import type { Task } from '@/features/tasks/model/types'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { api } from '@/api/client'
import { toTimerTask, useTimerStore } from '@/features/task-timer'
import { useTaskStore } from '@/features/tasks/model/task-store'
import CurrentTaskWidget from '@/features/tasks/ui/CurrentTaskWidget.vue'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), put: vi.fn() },
}))

// Часы фиксированы: окно помидоро-задачи считается из её настроек
// (2x25 + 5 = 55 минут), а не из durationMinutes, и «сейчас» не должно
// уползать на границу all-day.
const NOW = new Date('2026-08-13T12:00:00')
const MINUTE = 60 * 1000
const TASK_ID = 'e797ece0-197b-452a-8cc1-123456789012'
let router: ReturnType<typeof createRouter>

function activeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Математика',
    completed: false,
    dueDate: new Date(NOW.getTime() - 10 * MINUTE),
    isPomodoroTask: true,
    pomodoroCount: 2,
    pomodoroDuration: 25,
    ...overrides,
  } as Task
}

function mountWith(tasks: Task[]) {
  useTaskStore().tasks = tasks
  return mount(CurrentTaskWidget, { global: { plugins: [router] } })
}

describe('currentTaskWidget', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    setActivePinia(createPinia())
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/tasks/:taskId', name: 'task', component: { template: '<div />' } },
      ],
    })
    vi.clearAllMocks()

    let rev = 0
    let currentTaskId: string | null = null
    vi.mocked(api.post).mockImplementation(async (_url: string, body?: unknown) => {
      const cmd = body as { type?: string, taskId?: string } | undefined
      rev += 1
      if (cmd?.type === 'start') {
        currentTaskId = cmd.taskId ?? 'task-1'
        return {
          data: {
            sessionId: 'session-1',
            revision: rev,
            serverNow: NOW.toISOString(),
            status: 'running',
            taskId: currentTaskId,
            phase: 1,
            phaseDurationMs: 25 * MINUTE,
            remainingMs: null,
            expiresAt: new Date(NOW.getTime() + 25 * MINUTE).toISOString(),
            settings: {
              pomodoroTime: 25,
              breakTime: 5,
              longBreakTime: 15,
              longBreakInterval: 4,
              countPomodoro: 2,
            },
          },
        }
      }
      return {
        data: {
          sessionId: 'session-1',
          revision: rev,
          serverNow: NOW.toISOString(),
          status: 'paused',
          taskId: currentTaskId,
          phase: 1,
          phaseDurationMs: 25 * MINUTE,
          remainingMs: 20 * MINUTE,
          expiresAt: null,
          settings: {
            pomodoroTime: 25,
            breakTime: 5,
            longBreakTime: 15,
            longBreakInterval: 4,
            countPomodoro: 2,
          },
        },
      }
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('не рендерит ничего, когда активных задач нет', () => {
    const wrapper = mountWith([activeTask({ dueDate: new Date(NOW.getTime() + 300 * MINUTE) })])

    expect(wrapper.text()).not.toContain('Текущая задача')
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('показывает название активной помидоро-задачи и кнопку запуска', () => {
    const wrapper = mountWith([activeTask()])

    expect(wrapper.text()).toContain('Идёт сейчас')
    expect(wrapper.text()).toContain('Математика')
    expect(wrapper.find('button').exists()).toBe(true)
  })

  it('показывает остаток времени и счётчик помидоров', () => {
    // Окно 2x25+5 = 55 мин, прошло 10 → осталось 45.
    const wrapper = mountWith([activeTask({ pomodoroCompleted: 1 })])

    expect(wrapper.text()).toContain('осталось 45 мин')
    expect(wrapper.text()).toContain('1/2')
  })

  it('у не-помидоро задачи остаток есть, счётчика помидоров нет', () => {
    const wrapper = mountWith([activeTask({ isPomodoroTask: false, durationMinutes: 60 })])

    expect(wrapper.text()).toContain('осталось 50 мин')
    expect(wrapper.text()).not.toContain('/')
  })

  it('прогресс-бар отражает долю пройденного окна', () => {
    // 10 из 55 минут ≈ 18%
    const wrapper = mountWith([activeTask()])
    const fill = wrapper.find('[aria-hidden="true"] > div')

    expect(fill.attributes('style')).toContain('width: 18%')
  })

  it('не показывает кнопку у не-помидоро задачи', () => {
    const wrapper = mountWith([activeTask({ isPomodoroTask: false, durationMinutes: 60 })])

    expect(wrapper.text()).toContain('Математика')
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('клик по кнопке запускает таймер по этой задаче', async () => {
    const wrapper = mountWith([activeTask()])
    const spy = vi.spyOn(useTimerStore(), 'startTask').mockImplementation(() => {})

    await wrapper.find('button').trigger('click')

    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-1' }))
  })

  // Суть виджета: он обязан сам перестать показывать задачу, когда её окно
  // истекло, без перезагрузки страницы.
  it('убирает задачу, когда её окно истекает по тику часов', async () => {
    const wrapper = mountWith([activeTask({ isPomodoroTask: false, durationMinutes: 60 })])
    expect(wrapper.text()).toContain('Математика')

    vi.setSystemTime(new Date(NOW.getTime() + 60 * MINUTE))
    await vi.advanceTimersByTimeAsync(60_000)

    expect(wrapper.text()).not.toContain('Математика')
  })

  it('тикающая сессия по этой задаче — метка вместо кнопки', async () => {
    const wrapper = mountWith([activeTask()])
    const timer = useTimerStore()
    await timer.startTask(toTimerTask(activeTask()))
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('идёт')
    // Кнопки нет намеренно: startTask отмотал бы сессию к первой фазе.
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('пауза сохраняет кнопку «Продолжить»', async () => {
    const wrapper = mountWith([activeTask()])
    const timer = useTimerStore()
    await timer.startTask(toTimerTask(activeTask()))
    await timer.pauseTimer()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('пауза')
    expect(wrapper.text()).not.toContain('идёт')
    expect(wrapper.find('button').attributes('aria-label')).toContain('Продолжить')
  })

  it('кнопка на паузе продолжает сессию, а не начинает заново', async () => {
    const wrapper = mountWith([activeTask()])
    const timer = useTimerStore()
    await timer.startTask(toTimerTask(activeTask()))
    await timer.pauseTimer()
    await wrapper.vm.$nextTick()

    const resume = vi.spyOn(timer, 'toggleTimer').mockImplementation(async () => {})
    const restart = vi.spyOn(timer, 'startTask').mockImplementation(async () => {})
    await wrapper.find('button').trigger('click')

    expect(resume).toHaveBeenCalled()
    expect(restart).not.toHaveBeenCalled()
  })

  it('таймер по другой задаче кнопку не убирает', async () => {
    const wrapper = mountWith([activeTask()])
    const timer = useTimerStore()
    await timer.startTask(toTimerTask(activeTask({ id: 'другая' })))
    timer.isActive = true
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain('идёт')
    expect(wrapper.find('button').attributes('aria-label')).toContain('Запустить')
  })

  it('показывает все активные задачи, когда их несколько', () => {
    const wrapper = mountWith([
      activeTask(),
      activeTask({ id: 'task-2', title: 'Рабочая сессия' }),
    ])

    expect(wrapper.text()).toContain('Математика')
    expect(wrapper.text()).toContain('Рабочая сессия')
  })

  it('переходит к задаче по клику на карточку', async () => {
    const wrapper = mountWith([activeTask({ id: TASK_ID })])

    await wrapper.find('[role="link"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe(`/tasks/${TASK_ID}`)
  })

  it('переходит к задаче клавишей Enter', async () => {
    const wrapper = mountWith([activeTask({ id: TASK_ID })])

    await wrapper.find('[role="link"]').trigger('keydown.enter')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe(`/tasks/${TASK_ID}`)
  })

  it('не открывает задачу по клику на кнопку помодоро', async () => {
    const wrapper = mountWith([activeTask({ id: TASK_ID })])

    await wrapper.find('button').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  it('не делает виртуальную повторяющуюся задачу ссылкой', () => {
    const wrapper = mountWith([activeTask({ id: `${TASK_ID}__virtual__20260813` })])

    expect(wrapper.find('[role="link"]').exists()).toBe(false)
  })

  it('открывает вторую обычную задачу по клику на прогресс карточки', async () => {
    const secondTaskId = 'a797ece0-197b-452a-8cc1-123456789012'
    const wrapper = mountWith([
      activeTask(),
      activeTask({ id: secondTaskId, title: 'Обычная задача', isPomodoroTask: false, durationMinutes: 60 }),
    ])

    await wrapper.findAll('.rounded-md.border')[1].find('[aria-hidden="true"] > div').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe(`/tasks/${secondTaskId}`)
  })
})
