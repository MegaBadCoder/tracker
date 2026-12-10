import type { VueWrapper } from '@vue/test-utils'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, provide } from 'vue'
import { api } from '@/api/client'
import AppHeader from '@/components/AppHeader.vue'
import { useTimerDisplayStore } from '@/features/task-timer/model/timer-display-store'
import { useTimerStore } from '@/features/task-timer/model/timer-store'
import type { TimerCommandPayload, TimerSnapshot } from '@/features/task-timer/types'
import TimeBlock from '@/features/task-timer/ui/TimeBlock.vue'

vi.mock('vue-router', () => ({ useRouter: () => ({ back: vi.fn() }) }))
vi.mock('@/composables/useSse', () => ({ useSse: vi.fn() }))
vi.mock('@/composables/useSounds', () => ({ useSounds: () => ({ play: vi.fn() }) }))
vi.mock('@/api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}))

const SETTINGS = {
  pomodoroTime: 45,
  breakTime: 5,
  longBreakTime: 15,
  longBreakInterval: 4,
  countPomodoro: 10,
}

const Harness = defineComponent({
  components: { AppHeader, TimeBlock },
  setup() {
    provide('taskTimerAvailable', true)
  },
  template: '<AppHeader title="Задачи" /><TimeBlock />',
})

describe('тихий режим таймера', () => {
  let pinia: ReturnType<typeof createPinia>
  let wrapper: VueWrapper
  let serverState: TimerSnapshot

  function makeRunning(remainingMs: number, revision: number): TimerSnapshot {
    const now = Date.now()
    return {
      sessionId: 'session-1',
      revision,
      serverNow: new Date(now).toISOString(),
      status: 'running',
      taskId: 'task-1',
      phase: 1,
      phaseDurationMs: 45 * 60_000,
      remainingMs: null,
      expiresAt: new Date(now + remainingMs).toISOString(),
      settings: SETTINGS,
    }
  }

  function makePaused(phase: number, remainingMs: number, revision: number): TimerSnapshot {
    return {
      sessionId: 'session-1',
      revision,
      serverNow: new Date(Date.now()).toISOString(),
      status: 'paused',
      taskId: 'task-1',
      phase,
      phaseDurationMs: phase % 2 === 1 ? 45 * 60_000 : 5 * 60_000,
      remainingMs,
      expiresAt: null,
      settings: SETTINGS,
    }
  }

  function makeIdle(revision: number): TimerSnapshot {
    return {
      sessionId: 'session-1',
      revision,
      serverNow: new Date(Date.now()).toISOString(),
      status: 'idle',
      taskId: null,
      phase: 0,
      phaseDurationMs: 0,
      remainingMs: null,
      expiresAt: null,
      settings: null,
    }
  }

  beforeEach(async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, String(v)) },
      removeItem: (k: string) => { storage.delete(k) },
      clear: () => { storage.clear() },
    })

    serverState = makePaused(1, 2470_000, 1)

    vi.mocked(api.get).mockImplementation(async () => ({ data: serverState }))
    vi.mocked(api.post).mockImplementation(async (_url: string, body?: unknown) => {
      const cmd = body as TimerCommandPayload
      const nextRev = serverState.revision + 1
      if (cmd.type === 'pause') {
        serverState = makePaused(serverState.phase, 2470_000, nextRev)
      } else if (cmd.type === 'resume') {
        serverState = makeRunning(serverState.remainingMs ?? 2470_000, nextRev)
      } else if (cmd.type === 'finish') {
        serverState = makePaused(serverState.phase + 1, 5 * 60_000, nextRev)
      } else if (cmd.type === 'stop') {
        serverState = makeIdle(nextRev)
      }
      return { data: serverState }
    })

    pinia = createPinia()
    setActivePinia(pinia)
    wrapper = mount(Harness, { attachTo: document.body, global: { plugins: [pinia] } })
    await flushPromises()
  })

  afterEach(() => {
    wrapper.unmount()
    disposePinia(pinia)
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function collapse() {
    await wrapper.get('[aria-label="Свернуть таймер в шапку"]').trigger('click')
    await flushPromises()
  }

  async function openControls() {
    await wrapper.get('.quiet-timer').trigger('click')
    await flushPromises()
  }

  async function clickControl(label: string) {
    const button = document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)
    expect(button).not.toBeNull()
    button!.click()
    await flushPromises()
  }

  it('сворачивается в шапку без изменения сессии и продолжает отсчёт', async () => {
    let mono = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => mono)
    const timer = useTimerStore()
    await timer.toggleTimer()
    await flushPromises()
    const interval = timer.timerInterval
    await collapse()

    expect(wrapper.find('.timer-compact').exists()).toBe(false)
    expect(wrapper.get('header .quiet-timer').text()).toBe('41:10')
    expect(timer.isActive).toBe(true)
    expect(timer.timerInterval).toBe(interval)
    expect(timer.timeBlock).toBe(2470)
    expect(timer.phase).toBe(1)

    mono += 1000
    timer.recalcTimeBlock()
    await nextTick()
    expect(wrapper.get('.quiet-timer').text()).toBe('41:09')
  })

  it('открывает управление только нажатием, ставит паузу и продолжает таймер', async () => {
    await useTimerStore().toggleTimer()
    await flushPromises()
    await collapse()
    await wrapper.get('.quiet-timer').trigger('mouseenter')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    await openControls()
    await clickControl('Приостановить таймер')
    expect(useTimerStore().isActive).toBe(false)
    expect(wrapper.get('.quiet-timer').attributes('aria-label')).toContain('пауза')
    expect(wrapper.get('.quiet-timer').classes()).not.toContain('quiet-timer-work')
    await clickControl('Продолжить таймер')
    expect(useTimerStore().isActive).toBe(true)
  })

  it('закрывает управление по Escape и возвращает фокус кругу', async () => {
    await collapse()
    await openControls()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(wrapper.get('.quiet-timer').attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(wrapper.get('.quiet-timer').element)
  })

  it('возвращается из полного экрана в круг без нижней панели', async () => {
    await collapse()
    await openControls()
    await clickControl('Открыть таймер на весь экран')
    expect(wrapper.find('.quiet-timer').exists()).toBe(false)
    expect(wrapper.find('.timer-fullscreen').exists()).toBe(true)
    await clickControl('Выйти из полноэкранного таймера')
    expect(wrapper.find('.timer-fullscreen').exists()).toBe(false)
    expect(wrapper.find('.timer-compact').exists()).toBe(false)
    expect(wrapper.find('.quiet-timer').exists()).toBe(true)
  })

  it('завершает интервал без раскрытия панели и сохраняет режим при пересоздании store', async () => {
    await useTimerStore().toggleTimer()
    await flushPromises()
    await collapse()
    await openControls()
    await clickControl('Завершить интервал')
    expect(useTimerStore().phase).toBe(2)
    expect(wrapper.find('.timer-compact').exists()).toBe(false)
    expect(wrapper.get('.quiet-timer').text()).toBe('05:00')

    const restoredPinia = createPinia()
    expect(useTimerDisplayStore(restoredPinia).isQuiet).toBe(true)
    disposePinia(restoredPinia)
    setActivePinia(pinia)
  })

  it('возвращает нижнюю панель по явному выбору и запоминает его', async () => {
    await collapse()
    await openControls()
    const button = Array.from(document.querySelectorAll('button')).find(node => node.textContent?.includes('Вернуть нижнюю панель'))
    button!.click()
    await flushPromises()
    expect(wrapper.find('.quiet-timer').exists()).toBe(false)
    expect(wrapper.find('.timer-compact').exists()).toBe(true)
    expect(window.localStorage.getItem('alfy:timer:quiet')).toBe('false')
  })

  it('оставляет круг закрытым при автоматическом окончании отсчёта', async () => {
    let mono = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => mono)
    const timer = useTimerStore()
    await timer.toggleTimer()
    await flushPromises()
    await collapse()

    serverState = makePaused(2, 5 * 60_000, serverState.revision + 1)
    mono += 2470_000
    timer.recalcTimeBlock()
    await flushPromises()
    await nextTick()

    expect(timer.phase).toBe(2)
    expect(timer.isActive).toBe(false)
    expect(wrapper.get('.quiet-timer').text()).toBe('05:00')
    expect(wrapper.get('.quiet-timer').attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('.timer-compact').exists()).toBe(false)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('убирает круг и открытое управление после сброса сессии', async () => {
    await collapse()
    await openControls()
    await useTimerStore().resetToInitialState()
    await flushPromises()
    expect(wrapper.find('.quiet-timer').exists()).toBe(false)
    expect(wrapper.find('.timer-compact').exists()).toBe(false)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
})
