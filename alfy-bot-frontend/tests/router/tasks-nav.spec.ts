import { describe, expect, it } from 'vitest'
import { tasksNavLinks } from '@/router/tasks-nav'

// Модуль импортируется без активной Pinia — ровно так, как это происходит в
// приложении: ссылки собираются раньше, чем поднимается стор. Счётчик поэтому
// тунк: разверни его на уровне модуля, и импорт упадёт.
describe('tasksNavLinks', () => {
  it('собирается без активной Pinia', () => {
    expect(tasksNavLinks.map(link => link.to)).toEqual([
      '/tasks',
      '/tasks/today',
      '/tasks/calendar',
      '/tasks/team',
    ])
  })

  it('счётчики «Сегодня» и «Команда» вычисляются при показе', () => {
    const today = tasksNavLinks.find(link => link.to === '/tasks/today')
    const inbox = tasksNavLinks.find(link => link.to === '/tasks')

    expect(tasksNavLinks.find(link => link.to === '/tasks/team')?.count?.(new Date())).toBe(0)
    expect(typeof today!.count).toBe('function')
    expect(inbox!.count).toBeUndefined()
  })
})
