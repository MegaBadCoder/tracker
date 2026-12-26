import { isAxiosError } from 'axios'
import { intlLocale } from '@/composables/useLocale'

export interface Agent {
  id: string
  name: string
  instructions: string
  webhook: string
  paused: boolean
}
export interface Dashboard {
  userId: number
  projects: { id: string, title: string, userId: number, pending: number }[]
  agents: Agent[]
}
export interface Member {
  id: string
  ownerId: number
  name: string
  kind: 'agent' | 'user'
  active: boolean
  executor: boolean
}
export const operations = {
  claim: 'Взять свободную задачу',
  create: 'Создать задачу',
  edit: 'Изменить свою задачу',
  assign: 'Назначить исполнителя',
  complete: 'Завершить свою задачу',
}
export interface Seat {
  agentId: string
  ownerId: number
  paused: boolean
  executor: boolean
  notifyFree: boolean
  permissions: Record<keyof typeof operations, 'allow' | 'review' | 'deny'>
}
export interface SharedTask {
  id: string
  title: string
  description: string | null
  priority: string | null
  assigneeId: string | null
}
export interface Proposal {
  id: string
  agentName: string
  ownerId: number
  revision: number
  status: 'applied' | 'pending' | 'rejected' | 'stale'
  feedback: string
  reason: string
  createdAt: string
  reviewerId: number | null
  accepted: number[]
  before: Record<string, SharedTask>
  actions: (Partial<SharedTask> & { type: keyof typeof operations, taskId?: string })[]
}
export interface Team {
  isOwner: boolean
  ownerId: number
  projectId: string
  members: Member[]
  revision: number
  seats: Seat[]
  constitutions: { date: string, version: number, text: string }[]
  tasks: SharedTask[]
  requests: Proposal[]
  signals: { id: string, agentId: string, type: string, status: string, outcome: string, attempts: number, createdAt: string }[]
}

export function explain(e: unknown) {
  const message = isAxiosError(e) && e.response?.data?.message
  return message ? String(message) : 'Операция не удалась. Обновите данные проекта.'
}

export function teamDate(value: string) {
  return new Date(value).toLocaleString(intlLocale.value, { dateStyle: 'medium', timeStyle: 'short' })
}
