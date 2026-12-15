<script setup lang="ts">
import type { TaskProgress } from '../lib/active-tasks'
import type { Task } from '../model/types'
import type { TaskTimerState } from '@/features/task-timer'
import { Play } from 'lucide-vue-next'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { useNow } from '@/composables/useNow'
import { getTaskTimerState, toTimerTask, useTimerStore } from '@/features/task-timer'
import { getActiveTasksAt, getTaskProgressAt } from '../lib/active-tasks'
import { formatPomodoro, formatRemaining } from '../lib/formatters'
import { taskLinkPath } from '../lib/task-link'
import { useTaskStore } from '../model/task-store'

interface ActiveRow {
  task: Task
  progress: TaskProgress
  timerState: TaskTimerState
}

const { tasks } = storeToRefs(useTaskStore())
const timerStore = useTimerStore()
const router = useRouter()
const { activeTaskId, phase, isActive } = storeToRefs(timerStore)
const now = useNow()

const rows = computed<ActiveRow[]>(() =>
  getActiveTasksAt(tasks.value, now.value)
    .map(task => ({
      task,
      progress: getTaskProgressAt(task, now.value),
      timerState: getTaskTimerState(task.id, {
        activeTaskId: activeTaskId.value,
        phase: phase.value,
        isActive: isActive.value,
      }),
    }))
    .filter((row): row is ActiveRow => row.progress !== null),
)

function pomodoroLabel(task: Task): string | null {
  if (!task.isPomodoroTask)
    return null
  return `${formatPomodoro(task.pomodoroCompleted || 0)}/${task.pomodoroCount || 0}`
}

function openTask(task: Task): void {
  const path = taskLinkPath(task.id)
  if (path)
    void router.push(path)
}

/**
 * Paused sessions resume; idle ones start fresh. startTask() rewinds to the
 * first phase, so calling it on a live session would discard finished pomodoros.
 */
function handlePlay(row: ActiveRow): void {
  if (row.timerState === 'paused') {
    timerStore.toggleTimer()
    return
  }
  timerStore.startTask(toTimerTask(row.task))
}
</script>

<template>
  <div v-if="rows.length" class="px-4 mt-4">
    <span class="text-[11px] font-medium text-sidebar-foreground/60 uppercase tracking-wide">
      Идёт сейчас
    </span>

    <div class="flex flex-col gap-2 mt-1.5">
      <div
        v-for="{ task, progress, timerState } in rows"
        :key="task.id"
        class="relative overflow-hidden rounded-md border border-sidebar-border bg-sidebar-accent/60 pl-3 pr-2 py-2 transition-colors duration-200 hover:bg-sidebar-accent"
        @click="openTask(task)"
      >
        <!-- Живая полоса слева: эхо линии текущего времени в календаре -->
        <span class="absolute left-0 inset-y-0 w-[3px] bg-primary" aria-hidden="true" />

        <div class="flex items-center gap-1">
          <span
            class="truncate flex-1 text-sm font-medium leading-tight"
            :role="taskLinkPath(task.id) ? 'link' : undefined"
            :tabindex="taskLinkPath(task.id) ? 0 : undefined"
            @keydown.enter.prevent="openTask(task)"
          >{{ task.title }}</span>

          <span
            v-if="timerState !== 'idle'"
            class="shrink-0 flex items-center gap-1 text-[11px]"
            :class="timerState === 'running' ? 'text-red-500' : 'text-sidebar-foreground/50'"
          >
            <span
              class="size-1.5 rounded-full bg-current"
              :class="timerState === 'running' && 'animate-pulse motion-reduce:animate-none'"
            />
            {{ timerState === 'running' ? 'идёт' : 'пауза' }}
          </span>

          <!-- Пока сессия тикает, кнопки нет: перезапуск стёр бы отработанные помидоры -->
          <Button
            v-if="task.isPomodoroTask && timerState !== 'running'"
            variant="ghost"
            size="icon-sm"
            class="relative shrink-0 text-red-500 hover:text-red-500 hover:bg-red-500/10 cursor-pointer before:absolute before:-inset-1.5 before:content-['']"
            :aria-label="`${timerState === 'paused' ? 'Продолжить' : 'Запустить'} помодоро: ${task.title}`"
            @click.stop="handlePlay({ task, progress, timerState })"
          >
            <Play :size="14" />
          </Button>
        </div>

        <div class="mt-0.5 text-[11px] text-sidebar-foreground/60 tabular-nums">
          осталось {{ formatRemaining(progress.remainingMinutes) }}
          <template v-if="pomodoroLabel(task)">
            · {{ pomodoroLabel(task) }}
          </template>
        </div>

        <!-- Прогресс дублирует текст выше, поэтому скрыт от скринридеров -->
        <div class="mt-1.5 h-[3px] rounded-full bg-sidebar-foreground/15" aria-hidden="true">
          <div
            class="h-full rounded-full bg-primary transition-[width] duration-500 ease-linear motion-reduce:transition-none"
            :style="{ width: `${Math.round(progress.ratio * 100)}%` }"
          />
        </div>
      </div>
    </div>
  </div>
</template>
