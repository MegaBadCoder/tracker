<script setup lang="ts">
import type { Member, Proposal } from './model'
import { Bot, Check } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { operations, teamDate } from './model'

const props = defineProps<{ request: Proposal, members: Member[], editable: boolean, busy: boolean }>()
defineEmits<{ decide: [indices: number[], feedback: string] }>()
const checked = ref(props.request.actions.map(() => true))
const accepted = computed(() => checked.value.flatMap((on, i) => on ? [i] : []))
const feedback = ref('')
const state = { pending: 'На согласовании', rejected: 'Отклонено', applied: 'Применено', stale: 'Устарело' }
const name = (id?: string | null) => id ? props.members.find(m => m.id === id)?.name ?? 'Бывший участник' : 'Без исполнителя'
const priorities: Record<string, string> = { high: 'Высокий', medium: 'Средний', low: 'Низкий' }
function changes(action: Proposal['actions'][number]) {
  const before = action.taskId && props.request.before[action.taskId]
  if (!before)
    return []
  const rows = []
  if (action.title)
    rows.push(['Название', before.title, action.title])
  if (action.description !== undefined)
    rows.push(['Описание', before.description || 'Без описания', action.description || 'Без описания'])
  if (action.priority)
    rows.push(['Приоритет', priorities[before.priority ?? ''] ?? 'Без приоритета', priorities[action.priority]])
  if (action.type === 'assign')
    rows.push(['Исполнитель', name(before.assigneeId), name(action.assigneeId)])
  return rows
}
</script>

<template>
  <article class="space-y-4 rounded-xl border border-border p-4 text-sm sm:p-5">
    <header class="flex flex-wrap items-center gap-3">
      <Avatar class="size-10 rounded-xl">
        <AvatarFallback class="rounded-xl bg-primary/10 text-primary">
          <Bot class="size-5" />
        </AvatarFallback>
      </Avatar>
      <div class="min-w-0 flex-1 break-words">
        <h3 class="font-semibold">
          {{ request.agentName }} <span class="font-normal text-muted-foreground">· {{ name(`user:${request.ownerId}`) }}</span>
        </h3>
        <time class="text-xs text-muted-foreground" :datetime="request.createdAt">{{ teamDate(request.createdAt) }}</time>
      </div>
      <Badge v-if="request.status !== 'pending'" variant="secondary">
        {{ state[request.status] }}
      </Badge>
    </header>
    <p class="whitespace-pre-wrap break-words">
      {{ request.reason }}
    </p>
    <div class="divide-y divide-border rounded-lg bg-muted/60 px-3">
      <label v-for="(a, i) in request.actions" :key="i" class="flex items-start gap-3 py-3" :class="{ 'cursor-pointer': editable }">
        <Checkbox v-if="editable" class="mt-0.5" :disabled="busy" :model-value="checked[i]" @update:model-value="checked[i] = $event === true" />
        <span class="grid min-w-0 grid-cols-1 flex-1 gap-1 break-words">
          <span class="text-xs text-muted-foreground">{{ operations[a.type] }}<span v-if="request.status === 'applied'">{{ request.accepted.includes(i) ? ' · выполнено' : ' · пропущено' }}</span></span>
          <span class="font-medium">{{ a.taskId ? request.before[a.taskId]?.title : a.title }}</span>
          <template v-if="a.type === 'create'">
            <span v-if="a.description" class="whitespace-pre-wrap">{{ a.description }}</span>
            <span v-if="a.priority">Приоритет · {{ priorities[a.priority] }}</span>
          </template>
          <span v-for="[field, oldValue, newValue] in changes(a)" :key="field" class="mt-1 grid grid-cols-1 min-w-0 gap-1">
            <span class="text-xs text-muted-foreground">{{ field }}</span>
            <span class="whitespace-pre-wrap border-l-2 border-muted-foreground/40 pl-2 text-muted-foreground"><span class="text-xs font-medium">Было · </span>{{ oldValue }}</span>
            <span class="whitespace-pre-wrap border-l-2 border-primary pl-2"><span class="text-xs font-medium text-primary">Предложено · </span>{{ newValue }}</span>
          </span>
        </span>
      </label>
    </div>
    <p v-if="request.feedback" class="whitespace-pre-wrap break-words text-muted-foreground">
      {{ request.feedback }}
    </p>
    <template v-if="editable">
      <Textarea v-model="feedback" :disabled="busy" placeholder="Комментарий для агента" aria-label="Комментарий для агента" maxlength="2000" rows="2" />
      <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" class="max-sm:h-11" :disabled="busy" @click="$emit('decide', [], feedback)">
          Отклонить всё
        </Button>
        <Button class="max-sm:h-11" :disabled="busy || !accepted.length" @click="$emit('decide', accepted, feedback)">
          <Check />Принять выбранные · {{ accepted.length }}
        </Button>
      </div>
    </template>
  </article>
</template>
