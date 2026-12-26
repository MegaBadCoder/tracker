<script setup lang="ts">
import { onMounted, onUnmounted, provide } from 'vue'
import { CLIENT_ID } from '@/api/client-id'
import { useSse } from '@/composables/useSse'
import { useProjectStore } from '@/features/projects/model/project-store'
import { TimeBlock, useTimerStore } from '@/features/task-timer'
import { refreshApprovals } from '@/features/team/approval-count'
import { useTaskStore } from '@/features/tasks/model/task-store'

const TASKS_REFRESH_DEBOUNCE_MS = 300

const projectStore = useProjectStore()
const taskStore = useTaskStore()
const timerStore = useTimerStore()
provide('taskTimerAvailable', true)

let refreshTimer: ReturnType<typeof setTimeout> | null = null

function scheduleTasksRefresh() {
  if (refreshTimer)
    clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    void taskStore.refreshTasks()
  }, TASKS_REFRESH_DEBOUNCE_MS)
}

function isOwnEvent(data: unknown): boolean {
  return typeof data === 'object' && data !== null
    && (data as { originClientId?: unknown }).originClientId === CLIENT_ID
}

function parseRevision(data: unknown): number | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const raw = (data as { revision?: unknown }).revision
  const num = Number(raw)
  return Number.isFinite(num) ? num : undefined
}

useSse('/events', (event, data) => {
  if (event === 'approvals.changed') {
    void refreshApprovals()
  }
  else if (event === 'timer.updated') {
    timerStore.handleRemoteUpdate(parseRevision(data), isOwnEvent(data))
  }
  else if (event === 'tasks.changed' && !isOwnEvent(data)) {
    scheduleTasksRefresh()
  }
}, {
  onReconnect: () => {
    void refreshApprovals()
    void timerStore.restoreSession()
  },
})

function handleOnline() {
  void timerStore.restoreSession()
}

onMounted(() => {
  void refreshApprovals()
  window.addEventListener('online', handleOnline)
  if (projectStore.projects.length === 0) {
    projectStore.fetchProjects()
  }
})

onUnmounted(() => {
  window.removeEventListener('online', handleOnline)
  if (refreshTimer)
    clearTimeout(refreshTimer)
})
</script>

<template>
  <RouterView />
  <Teleport to="body">
    <TimeBlock />
  </Teleport>
</template>
