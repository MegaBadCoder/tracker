import { ref, computed, type Ref } from 'vue'
import { defineStore } from 'pinia'
import { api } from '@/api/client'
import type {
  TimerSettings,
  TimerSnapshot,
  TimerCommandPayload,
  TimerCommandType,
  PhaseInfo,
  Task,
  TimerSWMessage,
} from '../types'
import { useSounds } from '@/composables/useSounds'

const DEFAULT_SETTINGS = (): TimerSettings => ({
  pomodoroTime: 25,
  breakTime: 5,
  longBreakTime: 15,
  longBreakInterval: 4,
  countPomodoro: 10,
  taskId: null,
})

function sendToSW(message: TimerSWMessage): void {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.ready.then((reg) => {
    reg.active?.postMessage(message)
  })
}

function generateCommandId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function nowMono(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

function extractConflictSnapshot(err: unknown): TimerSnapshot | null {
  if (typeof err !== 'object' || err === null) return null
  const response = (err as { response?: { status?: number; data?: { snapshot?: TimerSnapshot } } }).response
  if (response?.status === 409 && response.data?.snapshot) {
    return response.data.snapshot
  }
  return null
}

export const useTimerStore = defineStore('timer', () => {
  const currentSettings: Ref<TimerSettings> = ref(DEFAULT_SETTINGS())
  const isActive = ref(false)
  const phase = ref(0)
  const phaseDurationMs = ref(0)
  const timeBlock = ref(0)
  const namePhase = ref('')
  const revision = ref(0)
  const sessionId: Ref<string | null> = ref(null)
  const timerInterval: Ref<ReturnType<typeof setInterval> | null> = ref(null)

  const { play: playSound } = useSounds()

  let deadlineMonoMs: number | null = null
  let swListenerRegistered = false
  let commandQueue: Promise<void> = Promise.resolve()
  let lastChimedKey: string | null = null
  let settleRequestedForKey: string | null = null

  const checkPhase = {
    isWorkPhase: (phaseNumber: number): boolean => phaseNumber % 2 === 1,
    isBreakPhase: (phaseNumber: number): boolean => phaseNumber % 2 === 0,
    isLongBreakPhase: (phaseNumber: number): boolean => {
      if (phaseNumber % 2 !== 0) return false
      const pomodoroNumber = phaseNumber / 2
      return pomodoroNumber % currentSettings.value.longBreakInterval === 0
    },
    isShortBreakPhase: (phaseNumber: number): boolean => {
      if (phaseNumber % 2 !== 0) return false
      const pomodoroNumber = phaseNumber / 2
      return pomodoroNumber % currentSettings.value.longBreakInterval !== 0
    },
  }

  function calculateSeconds(minutes: number): number {
    return minutes * 60
  }

  function getPhaseInfo(phaseNumber: number): PhaseInfo {
    if (checkPhase.isWorkPhase(phaseNumber)) {
      return {
        time: calculateSeconds(currentSettings.value.pomodoroTime),
        name: 'Работа',
      }
    }

    if (checkPhase.isLongBreakPhase(phaseNumber)) {
      return {
        time: calculateSeconds(currentSettings.value.longBreakTime),
        name: 'Большой перерыв',
      }
    }

    return {
      time: calculateSeconds(currentSettings.value.breakTime),
      name: 'Короткий перерыв',
    }
  }

  function formatTime(seconds: number): string {
    const safe = Math.max(0, seconds)
    const mins = Math.floor(safe / 60)
    const secs = safe % 60
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  function updateTitle(): void {
    if (namePhase.value && timeBlock.value > 0) {
      document.title = `${formatTime(timeBlock.value)} - ${namePhase.value} | Pomodoro`
    } else {
      document.title = 'Pomodoro'
    }
  }

  function isStartTimeBlock(): boolean {
    if (phaseDurationMs.value > 0) {
      return timeBlock.value === Math.ceil(phaseDurationMs.value / 1000)
    }
    return timeBlock.value === getPhaseInfo(phase.value).time
  }

  function currentTimerKey(): string {
    return sessionId.value || currentSettings.value.taskId || 'pomodoro'
  }

  function stopLocalTicker(): void {
    if (timerInterval.value) {
      clearInterval(timerInterval.value)
      timerInterval.value = null
    }
    sendToSW({ type: 'TIMER_STOP', data: { id: currentTimerKey() } })
    isActive.value = false
    deadlineMonoMs = null
  }

  function requestNotificationPermission(): void {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission()
    }
  }

  function chimePhaseEnd(endedPhase: number): void {
    const key = `${sessionId.value ?? 'none'}:${endedPhase}`
    if (lastChimedKey === key) return
    lastChimedKey = key
    const isWorkEnd = checkPhase.isWorkPhase(endedPhase)
    playSound(isWorkEnd ? 'timer_end' : 'break_end')
  }

  function onLocalCountdownReachedZero(): void {
    const endedPhase = phase.value
    const key = `${sessionId.value ?? 'none'}:${endedPhase}:${revision.value}`
    stopLocalTicker()
    timeBlock.value = 0
    updateTitle()
    if (endedPhase > 0) {
      chimePhaseEnd(endedPhase)
    }
    if (settleRequestedForKey !== key) {
      settleRequestedForKey = key
      void restoreSession()
    }
  }

  function startLocalCountdown(remainingMs: number): void {
    const clampedMs = Math.max(0, remainingMs)
    if (clampedMs <= 0) {
      onLocalCountdownReachedZero()
      return
    }

    isActive.value = true
    deadlineMonoMs = nowMono() + clampedMs
    timeBlock.value = Math.ceil(clampedMs / 1000)
    updateTitle()

    registerSWListener()
    requestNotificationPermission()

    sendToSW({
      type: 'TIMER_START',
      data: {
        id: currentTimerKey(),
        expiresAt: Date.now() + clampedMs,
        phaseName: namePhase.value,
        revision: revision.value,
      },
    })

    timerInterval.value = setInterval(() => {
      if (deadlineMonoMs === null) return
      const leftMs = deadlineMonoMs - nowMono()
      if (leftMs <= 0) {
        onLocalCountdownReachedZero()
      } else {
        timeBlock.value = Math.ceil(leftMs / 1000)
        updateTitle()
      }
    }, 500)
  }

  function applySnapshot(snapshot: TimerSnapshot, rttMs = 0): void {
    if (snapshot.revision < revision.value) return

    const previousKey = currentTimerKey()
    if (timerInterval.value) {
      clearInterval(timerInterval.value)
      timerInterval.value = null
    }
    sendToSW({ type: 'TIMER_STOP', data: { id: previousKey } })
    isActive.value = false
    deadlineMonoMs = null

    revision.value = snapshot.revision
    sessionId.value = snapshot.sessionId

    if (snapshot.status === 'idle') {
      currentSettings.value = DEFAULT_SETTINGS()
      phase.value = 0
      phaseDurationMs.value = 0
      timeBlock.value = 0
      namePhase.value = ''
      updateTitle()
      return
    }

    const base = snapshot.settings ?? DEFAULT_SETTINGS()
    currentSettings.value = {
      pomodoroTime: base.pomodoroTime,
      breakTime: base.breakTime,
      longBreakTime: base.longBreakTime,
      longBreakInterval: base.longBreakInterval,
      countPomodoro: base.countPomodoro,
      taskId: snapshot.taskId,
    }

    phase.value = snapshot.phase
    phaseDurationMs.value = snapshot.phaseDurationMs
    namePhase.value = getPhaseInfo(snapshot.phase).name

    if (snapshot.status === 'paused') {
      const remMs = snapshot.remainingMs ?? snapshot.phaseDurationMs
      timeBlock.value = Math.max(0, Math.ceil(remMs / 1000))
      updateTitle()
      return
    }

    if (snapshot.status === 'running' && snapshot.expiresAt) {
      const expiresMs = Date.parse(snapshot.expiresAt)
      const serverNowMs = Date.parse(snapshot.serverNow)
      const rawRemaining = expiresMs - serverNowMs - Math.floor(rttMs / 2)
      const maxDuration = snapshot.phaseDurationMs > 0 ? snapshot.phaseDurationMs : rawRemaining
      const remainingMs = Math.max(0, Math.min(maxDuration, rawRemaining))
      startLocalCountdown(remainingMs)
    }
  }

  async function restoreSession(): Promise<void> {
    registerSWListener()
    const startedAt = nowMono()

    try {
      const { data: snapshot } = await api.get<TimerSnapshot>('/tasks/timer')
      if (!snapshot) return
      const rttMs = Math.max(0, nowMono() - startedAt)
      applySnapshot(snapshot, rttMs)
    } catch (err) {
      console.error('Ошибка восстановления сессии:', err)
    }
  }

  function handleRemoteUpdate(remoteRevision?: number, isOwn = false): void {
    if (isOwn && remoteRevision !== undefined && remoteRevision <= revision.value) {
      return
    }
    void restoreSession()
  }

  function enqueueCommand(
    typeOrResolver: TimerCommandType | (() => TimerCommandType),
    extra: { taskId?: string; shouldPlayFinishSound?: boolean } = {},
  ): Promise<void> {
    const commandId = generateCommandId()

    const run = async (): Promise<void> => {
      const type =
        typeof typeOrResolver === 'function' ? typeOrResolver() : typeOrResolver
      const payload: TimerCommandPayload = {
        type,
        commandId,
        expectedRevision: revision.value,
      }
      if (extra.taskId !== undefined) {
        payload.taskId = extra.taskId
      }

      const prevPhase = phase.value
      const startedAt = nowMono()

      try {
        const { data: snapshot } = await api.post<TimerSnapshot>(
          '/tasks/timer/command',
          payload,
        )
        const rttMs = Math.max(0, nowMono() - startedAt)
        if (type === 'finish' && extra.shouldPlayFinishSound && prevPhase > 0) {
          chimePhaseEnd(prevPhase)
        }
        applySnapshot(snapshot, rttMs)
      } catch (err) {
        const conflictSnapshot = extractConflictSnapshot(err)
        if (conflictSnapshot) {
          const rttMs = Math.max(0, nowMono() - startedAt)
          applySnapshot(conflictSnapshot, rttMs)
          return
        }
        console.error('Ошибка синхронизации таймера:', err)
      }
    }

    commandQueue = commandQueue.then(run, run)
    return commandQueue
  }

  function startTask(task: Task): Promise<void> {
    return enqueueCommand('start', { taskId: task.id })
  }

  function pauseTimer(): Promise<void> {
    return enqueueCommand('pause')
  }

  function toggleTimer(): Promise<void> {
    return enqueueCommand(() => (isActive.value ? 'pause' : 'resume'))
  }

  function stopTimeBlock(shouldPlaySound = false): Promise<void> {
    return enqueueCommand('finish', { shouldPlayFinishSound: shouldPlaySound })
  }

  function resetToInitialState(): Promise<void> {
    return enqueueCommand('stop')
  }

  function registerSWListener(): void {
    if (swListenerRegistered || !('serviceWorker' in navigator)) return
    swListenerRegistered = true

    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data as {
        type?: string
        data?: { id?: string; revision?: number }
      } | null
      if (data?.type !== 'TIMER_PHASE_END') return
      if (!isActive.value || phase.value <= 0) return
      if (data.data?.id && data.data.id !== currentTimerKey()) return
      if (
        data.data?.revision !== undefined &&
        data.data.revision !== revision.value
      ) {
        return
      }
      onLocalCountdownReachedZero()
    })
  }

  function ensureSWTimer(): void {
    if (!isActive.value || deadlineMonoMs === null) return
    const leftMs = Math.max(0, deadlineMonoMs - nowMono())
    sendToSW({
      type: 'TIMER_START',
      data: {
        id: currentTimerKey(),
        expiresAt: Date.now() + leftMs,
        phaseName: namePhase.value,
        revision: revision.value,
      },
    })
  }

  function recalcTimeBlock(): void {
    if (!isActive.value || deadlineMonoMs === null) return
    const leftMs = deadlineMonoMs - nowMono()
    if (leftMs <= 0) {
      onLocalCountdownReachedZero()
    } else {
      timeBlock.value = Math.ceil(leftMs / 1000)
      updateTitle()
    }
  }

  const isBreakPhase = computed(() => checkPhase.isBreakPhase(phase.value))

  /** Идентификатор задачи, к которой привязана текущая сессия таймера. */
  const activeTaskId = computed(() => currentSettings.value.taskId)

  return {
    isActive,
    activeTaskId,
    phase,
    timeBlock,
    namePhase,
    revision,
    sessionId,
    timerInterval,
    getPhaseInfo,
    resetToInitialState,
    stopTimeBlock,
    restoreSession,
    handleRemoteUpdate,
    isStartTimeBlock,
    pauseTimer,
    toggleTimer,
    startTask,
    formatTime,
    isBreakPhase,
    checkPhase,
    ensureSWTimer,
    recalcTimeBlock,
  }
})
