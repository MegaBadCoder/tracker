export interface TimerSettings {
  pomodoroTime: number
  breakTime: number
  longBreakTime: number
  longBreakInterval: number
  countPomodoro: number
  taskId: string | null
}

/** Настройки циклов помодоро, приходящие в снимке с сервера. */
export type TimerSettingsSnapshot = Omit<TimerSettings, 'taskId'>

/** Статус серверной сессии таймера. */
export type TimerSessionStatus = 'idle' | 'running' | 'paused'

/** Авторитетный снимок состояния таймера от `GET /tasks/timer` и `POST /tasks/timer/command`. */
export interface TimerSnapshot {
  sessionId: string | null
  revision: number
  serverNow: string
  status: TimerSessionStatus
  taskId: string | null
  phase: number
  phaseDurationMs: number
  remainingMs: number | null
  expiresAt: string | null
  settings: TimerSettingsSnapshot | null
}

/** Допустимые команды серверного таймера. */
export type TimerCommandType = 'start' | 'pause' | 'resume' | 'finish' | 'stop'

/** Тело запроса `POST /tasks/timer/command`. */
export interface TimerCommandPayload {
  type: TimerCommandType
  taskId?: string
  expectedRevision?: number
  commandId: string
}

export interface PhaseInfo {
  time: number
  name: string
}

export interface Task {
  id: string
  pomodoroTime: number
  breakTime: number
  longBreakTime: number
  longBreakInterval: number
  pomodoroCount: number
}

export interface TimerStartMessage {
  type: 'TIMER_START'
  data: { id: string; expiresAt: number; phaseName: string; revision: number }
}

export interface TimerPauseMessage {
  type: 'TIMER_PAUSE'
  data: { id: string }
}

export interface TimerStopMessage {
  type: 'TIMER_STOP'
  data: { id: string }
}

export type TimerSWMessage = TimerStartMessage | TimerPauseMessage | TimerStopMessage
