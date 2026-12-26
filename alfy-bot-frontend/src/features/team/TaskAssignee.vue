<script setup lang="ts">
import type { Member } from './model'
import { computed, onMounted, ref } from 'vue'
import { api } from '@/api/client'
import AssigneeMenu from './AssigneeMenu.vue'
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

async function update(id: string) {
  busy.value = true
  error.value = ''
  try {
    const { data } = await api.put(path, { assigneeId: id || null })
    selected.value = data.assigneeId ?? ''
  }
  catch (e) {
    error.value = explain(e)
  }
  finally { busy.value = false }
}
</script>

<template>
  <div v-if="eligible.length > 1 || selected" class="flex items-center gap-3 text-sm">
    <span class="text-muted-foreground">Исполнитель</span>
    <AssigneeMenu :members="members" :selected="selected" :disabled="!editable || busy" label="Исполнитель" @change="update" />
  </div>
  <p v-if="error" role="alert" class="text-xs text-destructive">
    {{ error }}
  </p>
</template>
