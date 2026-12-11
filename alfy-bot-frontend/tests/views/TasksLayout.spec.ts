import type { SseHandler } from '@/composables/useSse'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { CLIENT_ID } from '@/api/client-id'
import TasksLayout from '@/views/TasksLayout.vue'

let sseHandler: SseHandler | null = null
const taskStore = { refreshTasks: vi.fn() }
const timerStore = {
  phase: 0,
  restoreSession: vi.fn(),
  handleRemoteUpdate: vi.fn(),
}

vi.mock('@/composables/useSse', () => ({
  useSse: (_path: string, handler: SseHandler) => {
    sseHandler = handler
  },
}))

vi.mock('@/features/tasks/model/task-store', () => ({
  useTaskStore: () => taskStore,
}))

const mockStore = {
  projects: [] as Array<{ id: string }>,
  fetchProjects: vi.fn(),
}

vi.mock('@/features/projects/model/project-store', () => ({
  useProjectStore: () => mockStore,
}))

vi.mock('@/features/task-timer', () => ({
  TimeBlock: { template: '<div />' },
  useTimerStore: () => timerStore,
}))

describe('tasksLayout', () => {
  beforeEach(() => {
    mockStore.projects = []
    mockStore.fetchProjects.mockReset()
  })

  it('вызывает fetchProjects при монтировании, если список проектов пуст', async () => {
    mount(TasksLayout, {
      global: {
        stubs: {
          RouterView: { template: '<div />' },
        },
      },
    })

    await nextTick()
    expect(mockStore.fetchProjects).toHaveBeenCalledTimes(1)
  })

  it('не вызывает fetchProjects при монтировании, если проекты уже загружены', async () => {
    mockStore.projects = [{ id: 'proj-1' }]

    mount(TasksLayout, {
      global: {
        stubs: {
          RouterView: { template: '<div />' },
        },
      },
    })

    await nextTick()
    expect(mockStore.fetchProjects).not.toHaveBeenCalled()
  })

  describe('события SSE', () => {
    function mountLayout() {
      return mount(TasksLayout, {
        global: { stubs: { RouterView: { template: '<div />' } } },
      })
    }

    beforeEach(() => {
      vi.useFakeTimers()
      sseHandler = null
      taskStore.refreshTasks.mockReset()
      timerStore.restoreSession.mockReset()
      timerStore.handleRemoteUpdate.mockReset()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('перечитывает задачи один раз на пачку чужих tasks.changed', () => {
      mountLayout()

      sseHandler!('tasks.changed', {})
      sseHandler!('tasks.changed', { originClientId: 'other-tab' })
      expect(taskStore.refreshTasks).not.toHaveBeenCalled()

      vi.advanceTimersByTime(300)
      expect(taskStore.refreshTasks).toHaveBeenCalledTimes(1)
    })

    it('пропускает tasks.changed, вызванный этой же вкладкой', () => {
      mountLayout()

      sseHandler!('tasks.changed', { originClientId: CLIENT_ID })
      vi.advanceTimersByTime(300)

      expect(taskStore.refreshTasks).not.toHaveBeenCalled()
    })

    it('на timer.updated восстанавливает сессию таймера', () => {
      mountLayout()

      sseHandler!('timer.updated', {})

      expect(timerStore.handleRemoteUpdate).toHaveBeenCalledWith(undefined, false)
      expect(taskStore.refreshTasks).not.toHaveBeenCalled()
    })

    it('не обновляет задачи после размонтирования', () => {
      const wrapper = mountLayout()

      sseHandler!('tasks.changed', {})
      wrapper.unmount()
      vi.advanceTimersByTime(300)

      expect(taskStore.refreshTasks).not.toHaveBeenCalled()
    })
  })
})
