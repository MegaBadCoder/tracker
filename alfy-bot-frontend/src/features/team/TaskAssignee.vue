<script setup lang="ts">
import type { Member } from './model'
import { UserRound } from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import { api } from '@/api/client'
import { explain } from './model'

const props = defineProps<{ projectId: string, taskId: string, editable: boolean }>()
const path = `/teams/${props.projectId}/tasks/${props.taskId}/assignee`
const members = ref<Member[]>([])
const eligible = computed(() => members.value.filter(p => p.active && p.executor))
const selected = ref('')
const error = ref('')
const busy = ref(false)

async function load() {
  const { data } = await api.get<{ members: Member[], assigneeId: string | null }>(path)
  members.value = data.members
  selected.value = data.assigneeId ?? ''
}

onMounted(() => load().catch(() => {
  error.value = 'Не удалось загрузить участников'
}))

async function update(event: Event) {
  const menu = event.target as HTMLSelectElement
  busy.value = true
  error.value = ''
  try {
    const { data } = await api.put(path, { assigneeId: menu.value || null })
    selected.value = data.assigneeId ?? ''
  }
  catch (e) {
    menu.value = selected.value
    error.value = explain(e)
  }
  finally { busy.value = false }
}
</script>

<template>
  <label v-if="eligible.length > 1 || selected" class="flex items-center gap-2 text-sm">
    <UserRound class="size-4 text-muted-foreground" />
    Исполнитель
    <select :value="selected" :disabled="!editable || busy" class="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5" @change="update">
      <option value="">Без исполнителя</option>
      <option v-for="m in members.filter(m => (m.active && m.executor) || m.id === selected)" :key="m.id" :value="m.id" :disabled="!m.active || eligible.length < 2">
        {{ m.name }}{{ m.kind === 'agent' ? ' · агент' : '' }}{{ !m.active ? ' · пауза' : '' }}
      </option>
    </select>
  </label>
  <p v-if="error" role="alert" class="text-xs text-destructive">
    {{ error }}
  </p>
</template>
