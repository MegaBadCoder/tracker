import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { useTimerStore } from '@/features/task-timer'
import type { TimerSnapshot } from '@/features/task-timer/types'

vi.mock('@/api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    patch: vi.fn(),
  },
}))

vi.mock('@/composables/useSounds', () => ({
  useSounds: () => ({ play: vi.fn() }),
}))

const DEFAULT_SETTINGS = {
  pomodoroTime: 25,
  breakTime: 5,
  longBreakTime: 15,
  longBreakInterval: 4,
  countPomodoro: 10,
}

function makeSnapshot(overrides: Partial<TimerSnapshot> = {}): TimerSnapshot {
  return {
    sessionId: 'session-1',
    revision: 1,
    serverNow: '2026-12-10T10:12:00.000Z',
    status: 'running',
    taskId: 'task-1',
    phase: 1,
    phaseDurationMs: 25 * 60_000,
    remainingMs: null,
    expiresAt: '2026-12-10T10:27:00.000Z',
    settings: DEFAULT_SETTINGS,
    ...overrides,
  }
}

describe('timer store — серверная синхронизация', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('сбрасывает локальный таймер при снимке status=idle', async () => {
    const store = useTimerStore()
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: makeSnapshot({ revision: 1 }) })
      .mockResolvedValueOnce({
        data: makeSnapshot({
          revision: 2,
          status: 'idle',
          taskId: null,
          phase: 0,
          phaseDurationMs: 0,
          expiresAt: null,
          settings: null,
        }),
      })

    await store.restoreSession()
    expect(store.isActive).toBe(true)

    await store.restoreSession()
    expect(store.phase).toBe(0)
    expect(store.isActive).toBe(false)
    expect(store.timeBlock).toBe(0)
    expect(store.revision).toBe(2)
  })

  it('останавливает локальный тик, если на сервере сессия на паузе', async () => {
    vi.useFakeTimers()
    const store = useTimerStore()

    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: makeSnapshot({ revision: 1 }) })
      .mockResolvedValueOnce({
        data: makeSnapshot({
          revision: 2,
          status: 'paused',
          remainingMs: 500_000,
          expiresAt: null,
        }),
      })

    await store.restoreSession()
    expect(store.isActive).toBe(true)

    await store.restoreSession()
    expect(store.isActive).toBe(false)
    expect(store.phase).toBe(1)
    expect(store.timeBlock).toBe(500)
    expect(store.timerInterval).toBeNull()
  })

  it('после паузы и продолжения на A восстанавливает ровно 15:00 на B даже при рассинхроне часов', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T10:17:00.000Z'))

    const store = useTimerStore()
    vi.mocked(api.get).mockResolvedValue({
      data: makeSnapshot({
        revision: 3,
        serverNow: '2026-12-10T10:12:00.000Z',
        expiresAt: '2026-12-10T10:27:00.000Z',
        status: 'running',
      }),
    })

    await store.restoreSession()

    expect(store.isActive).toBe(true)
    expect(store.phase).toBe(1)
    expect(store.timeBlock).toBe(900)
    expect(store.activeTaskId).toBe('task-1')
  })

  it('игнорирует устаревший снимок с меньшей ревизией', async () => {
    const store = useTimerStore()
    vi.mocked(api.get)
      .mockResolvedValueOnce({
        data: makeSnapshot({
          revision: 5,
          status: 'idle',
          taskId: null,
          phase: 0,
          phaseDurationMs: 0,
          expiresAt: null,
          settings: null,
        }),
      })
      .mockResolvedValueOnce({ data: makeSnapshot({ revision: 3, status: 'running' }) })

    await store.restoreSession()
    await store.restoreSession()

    expect(store.revision).toBe(5)
    expect(store.isActive).toBe(false)
    expect(store.phase).toBe(0)
  })

  it('handleRemoteUpdate пропускает собственное эхо при уже применённой ревизии и запрашивает снимок при новой', async () => {
    const store = useTimerStore()
    vi.mocked(api.get).mockResolvedValue({ data: makeSnapshot({ revision: 4 }) })

    await store.restoreSession()
    expect(api.get).toHaveBeenCalledTimes(1)

    store.handleRemoteUpdate(4, true)
    expect(api.get).toHaveBeenCalledTimes(1)

    store.handleRemoteUpdate(5, true)
    expect(api.get).toHaveBeenCalledTimes(2)

    store.handleRemoteUpdate(4, false)
    expect(api.get).toHaveBeenCalledTimes(3)
  })

  it('при 409 Conflict на команде применяет актуальный снимок из ответа', async () => {
    const store = useTimerStore()
    vi.mocked(api.post).mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          message: 'Timer revision mismatch',
          snapshot: makeSnapshot({
            revision: 7,
            status: 'paused',
            remainingMs: 420_000,
            expiresAt: null,
          }),
        },
      },
    })

    await store.pauseTimer()

    expect(store.revision).toBe(7)
    expect(store.isActive).toBe(false)
    expect(store.timeBlock).toBe(420)
  })
})
