import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useTimerStore } from '@/features/task-timer/model/timer-store'
import { api } from '@/api/client'
import type { TimerSnapshot } from '@/features/task-timer/types'

vi.mock('@/api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    put: vi.fn(),
  },
}))

vi.mock('@/composables/useSounds', () => ({
  useSounds: () => ({ play: vi.fn() }),
}))

const POMODORO_TASK = {
  id: 'task-1',
  pomodoroTime: 25,
  breakTime: 5,
  longBreakTime: 15,
  longBreakInterval: 4,
  pomodoroCount: 4,
}

function makeSnapshot(overrides: Partial<TimerSnapshot> = {}): TimerSnapshot {
  return {
    sessionId: 'session-1',
    revision: 1,
    serverNow: '2026-12-10T10:00:00.000Z',
    status: 'running',
    taskId: 'task-1',
    phase: 1,
    phaseDurationMs: 25 * 60_000,
    remainingMs: null,
    expiresAt: '2026-12-10T10:25:00.000Z',
    settings: {
      pomodoroTime: 25,
      breakTime: 5,
      longBreakTime: 15,
      longBreakInterval: 4,
      countPomodoro: 4,
    },
    ...overrides,
  }
}

describe('timer store — серверные команды', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('startTask отправляет одну атомарную команду start без DELETE', async () => {
    const timer = useTimerStore()
    vi.mocked(api.post).mockResolvedValue({ data: makeSnapshot({ revision: 1 }) })

    await timer.startTask(POMODORO_TASK)

    expect(api.delete).not.toHaveBeenCalled()
    expect(api.post).toHaveBeenCalledWith(
      '/tasks/timer/command',
      expect.objectContaining({
        type: 'start',
        taskId: 'task-1',
        expectedRevision: 0,
      }),
    )
    expect(timer.isActive).toBe(true)
    expect(timer.phase).toBe(1)
    expect(timer.timeBlock).toBe(1500)
  })

  it('stopTimeBlock отправляет команду finish и не дёргает /tasks/:id/pomodoro напрямую', async () => {
    const timer = useTimerStore()
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: makeSnapshot({ revision: 1 }) })
      .mockResolvedValueOnce({
        data: makeSnapshot({
          revision: 2,
          status: 'paused',
          phase: 2,
          phaseDurationMs: 5 * 60_000,
          remainingMs: 5 * 60_000,
          expiresAt: null,
        }),
      })

    await timer.startTask(POMODORO_TASK)
    await timer.stopTimeBlock(true)

    expect(api.patch).not.toHaveBeenCalled()
    expect(api.post).toHaveBeenLastCalledWith(
      '/tasks/timer/command',
      expect.objectContaining({
        type: 'finish',
        expectedRevision: 1,
      }),
    )
    expect(timer.phase).toBe(2)
    expect(timer.isActive).toBe(false)
    expect(timer.timeBlock).toBe(300)
  })

  it('быстрые команды pause → resume выполняются строго по очереди с актуальной ревизией', async () => {
    const timer = useTimerStore()
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: makeSnapshot({ revision: 1, status: 'running' }) })
      .mockResolvedValueOnce({
        data: makeSnapshot({
          revision: 2,
          status: 'paused',
          remainingMs: 900_000,
          expiresAt: null,
        }),
      })
      .mockResolvedValueOnce({
        data: makeSnapshot({
          revision: 3,
          status: 'running',
          serverNow: '2026-12-10T10:12:00.000Z',
          expiresAt: '2026-12-10T10:27:00.000Z',
        }),
      })

    await timer.startTask(POMODORO_TASK)
    const p1 = timer.toggleTimer()
    const p2 = timer.toggleTimer()
    await Promise.all([p1, p2])

    expect(api.post).toHaveBeenNthCalledWith(
      2,
      '/tasks/timer/command',
      expect.objectContaining({ type: 'pause', expectedRevision: 1 }),
    )
    expect(api.post).toHaveBeenNthCalledWith(
      3,
      '/tasks/timer/command',
      expect.objectContaining({ type: 'resume', expectedRevision: 2 }),
    )
    expect(timer.revision).toBe(3)
    expect(timer.isActive).toBe(true)
    expect(timer.timeBlock).toBe(900)
  })
})
