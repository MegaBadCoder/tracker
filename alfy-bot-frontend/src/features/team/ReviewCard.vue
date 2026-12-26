<script setup lang="ts">
import type { Member, Proposal } from './model'
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { operations } from './model'

const props = defineProps<{ request: Proposal, members: Member[], editable: boolean, busy: boolean }>()
defineEmits<{ decide: [indices: number[], feedback: string] }>()
const accepted = ref(props.request.actions.map((_, i) => i))
const feedback = ref('')
const state = { pending: 'На согласовании', rejected: 'Отклонено', applied: 'Применено', stale: 'Устарело' }
const name = (id?: string | null) => id ? props.members.find(m => m.id === id)?.name ?? 'Бывший участник' : 'Без исполнителя'
</script>

<template>
  <article class="space-y-3 rounded-xl border p-4 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-1">
      <strong>{{ request.agentName }} · {{ name(`user:${request.ownerId}`) }}</strong>
      <span class="text-xs text-muted-foreground">{{ new Date(request.createdAt).toLocaleString() }} · {{ state[request.status] }}</span>
    </div>
    <p class="whitespace-pre-wrap break-words">
      {{ request.reason }}
    </p>
    <label v-for="(a, i) in request.actions" :key="i" class="flex items-start gap-3 border-t pt-3">
      <input v-if="editable" v-model="accepted" type="checkbox" class="mt-1" :value="i">
      <div class="min-w-0 break-words">
        <div class="text-xs text-muted-foreground">
          {{ operations[a.type] }}
          <span v-if="!editable && request.status === 'applied'">{{ request.accepted.includes(i) ? ' · выполнено' : ' · пропущено' }}</span>
        </div>
        <span v-if="a.taskId">{{ request.before[a.taskId]?.title }}</span>
        <strong v-if="a.title">{{ a.taskId ? ' → ' : '' }}{{ a.title }}</strong>
        <p v-if="a.description !== undefined" class="whitespace-pre-wrap">{{ a.taskId ? `${request.before[a.taskId]?.description || 'Без описания'} → ` : '' }}{{ a.description || 'Без описания' }}</p>
        <p v-if="a.priority">{{ a.taskId ? `${request.before[a.taskId]?.priority || 'Без приоритета'} → ` : '' }}{{ a.priority }}</p>
        <p v-if="a.type === 'assign' && a.taskId">{{ name(request.before[a.taskId]?.assigneeId) }} → {{ name(a.assigneeId) }}</p>
      </div>
    </label>
    <p v-if="request.feedback" class="rounded-md bg-muted p-3">
      {{ request.feedback }}
    </p>
    <template v-if="editable">
      <textarea v-model="feedback" placeholder="Комментарий для агента" aria-label="Комментарий для агента" class="w-full rounded-md border bg-background p-2" maxlength="2000" />
      <div class="flex flex-wrap justify-end gap-2">
        <Button variant="outline" size="sm" :disabled="busy" @click="$emit('decide', [], feedback)">
          Отклонить всё
        </Button>
        <Button size="sm" :disabled="busy || !accepted.length" @click="$emit('decide', accepted, feedback)">
          Принять выбранные · {{ accepted.length }}
        </Button>
      </div>
    </template>
  </article>
</template>
