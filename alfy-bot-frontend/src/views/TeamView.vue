<script setup lang="ts">
import type { Dashboard, Member, Seat, SharedTask, Team } from '@/features/team/model'
import { Bot, RefreshCw, UserRound } from 'lucide-vue-next'
import { computed, inject, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '@/api/client'
import AppHeader from '@/components/AppHeader.vue'
import PageContainer from '@/components/PageContainer.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useConfirm } from '@/composables/useConfirm'
import AgentPanel from '@/features/team/AgentPanel.vue'
import { approvalCount } from '@/features/team/approval-count'
import { explain, operations } from '@/features/team/model'
import ReviewCard from '@/features/team/ReviewCard.vue'

const route = useRoute()
const router = useRouter()
const { confirm } = useConfirm()
const openSidebar = inject<() => void>('openSidebar')
const dashboard = ref<Dashboard>({ userId: 0, projects: [], agents: [] })
const team = ref<Team>()
const tab = ref(route.query.tab === 'agents' ? 'Мои агенты' : 'Участники')
const project = ref('')
const base = computed(() => `/teams/${project.value}`)
const error = ref('')
const info = ref('')
const busy = ref(false)
const invite = ref('')
const code = ref('')
const draft = ref('')
const pending = computed(() => team.value?.requests.filter(r => r.status === 'pending') ?? [])
const enabled = computed(() => team.value?.members.filter(m => m.active && m.executor) ?? [])
const available = computed(() => dashboard.value.agents.filter(a => !team.value?.seats.some(s => s.agentId === a.id)))
const tabs = ['Участники', 'Задачи', 'Согласования', 'Конституция', 'Вебхуки', 'Мои агенты']
const deliveries: Record<string, string> = { pending: 'В очереди', sent: 'Доставлено', failed: 'Ошибка', cancelled: 'Отменено', skipped: 'Без вебхука' }
const events: Record<string, string> = { 'task.assigned': 'Назначение', 'task.available': 'Новая задача', 'approval.decided': 'Решение', 'agent.wake': 'Пробуждение', 'agent.test': 'Проверка', 'rules.changed': 'Правила изменены' }
const memberName = (id: string) => team.value?.members.find(p => p.id === id)?.name ?? 'Бывший участник'
const seatName = (s: Seat) => memberName(`agent:${s.agentId}`)
const me = computed(() => `user:${dashboard.value.userId}`)
const formClass = 'min-w-0 rounded-md border bg-background px-2 py-1.5 text-sm'
let sequence = 0

async function load(id = project.value) {
  const n = ++sequence
  try {
    const { data } = await api.get<Dashboard>('/teams')
    if (n !== sequence)
      return
    dashboard.value = data
    approvalCount.value = data.projects.reduce((sum, p) => sum + p.pending, 0)
    const selected = data.projects.find(p => p.id === id) ?? data.projects.find(p => p.pending) ?? data.projects[0]
    if (!selected) {
      team.value = undefined
      project.value = ''
      return
    }
    if (selected.id !== project.value) {
      invite.value = ''
      team.value = undefined
    }
    project.value = selected.id
    const res = await api.get<Team>(base.value)
    if (n !== sequence)
      return
    team.value = res.data
    draft.value = team.value.constitutions[0]?.text ?? ''
  }
  catch (e) {
    if (n === sequence) {
      error.value = explain(e)
      team.value = undefined
    }
  }
}

async function run(work: () => Promise<unknown> = () => Promise.resolve(), message = '') {
  if (busy.value)
    return
  busy.value = true
  error.value = ''
  info.value = ''
  try {
    await work()
    info.value = message
    await load()
  }
  catch (e) { error.value = explain(e) }
  finally { busy.value = false }
}

async function changeProject(value: string) {
  await router.replace({ name: 'tasks-team', query: { project: value } })
}
function join() {
  return run(async () => {
    const { data } = await api.post('/teams/join', { code: code.value.trim() })
    code.value = ''
    await changeProject(data.projectId)
    project.value = data.projectId
    invite.value = ''
  })
}
function generate() {
  return run(async () => {
    invite.value = (await api.post(`${base.value}/invite`)).data.code
  })
}
async function remove(m: Member) {
  if (await confirm({ title: 'Исключить из проекта?', message: 'Участник потеряет доступ вместе со своими агентами. Назначения будут сняты.', confirmText: 'Исключить', variant: 'destructive' }))
    await run(() => api.delete(`${base.value}/members/${m.id}`))
}
async function finish(t: SharedTask) {
  if (await confirm({ title: 'Завершить задачу?', message: t.title, confirmText: 'Завершить' }))
    await run(() => api.post(`${base.value}/tasks/${t.id}/complete`))
}
function setAssignee(t: SharedTask, id: string) {
  return run(async () => {
    try {
      await api.put(`${base.value}/tasks/${t.id}/assignee`, { assigneeId: id || null })
    }
    catch (e) {
      await load()
      throw e
    }
  })
}
function wake(s: Seat, test: boolean) {
  return run(() => api.post(`${base.value}/agents/${s.agentId}/wake`, {}, { params: { test } }), 'Сигнал в очереди. Проверьте результат на вкладке «Вебхуки».')
}
function decide(id: string, accepted: number[], feedback: string) {
  return run(async () => {
    const { data } = await api.post(`${base.value}/requests/${id}`, { accepted, feedback })
    if (data.status === 'stale')
      error.value = data.feedback
  })
}
watch([tab, project, () => team.value?.signals], ([section, id, signals], _, cleanup) => {
  if (section !== 'Вебхуки' || !id || !signals?.some(s => s.status === 'pending'))
    return
  const timer = window.setTimeout(async () => {
    try {
      const { data } = await api.get<Team['signals']>(`/teams/${id}/signals`)
      if (team.value?.projectId === id && !busy.value)
        team.value.signals = data
    }
    catch (e) {
      if (team.value?.projectId === id)
        error.value = explain(e)
    }
  }, 5000)
  cleanup(() => window.clearTimeout(timer))
})
watch(approvalCount, () => {
  if (tab.value === 'Согласования' && !busy.value && team.value?.isOwner)
    void load()
})
onMounted(() => load(String(route.query.project ?? '')))
watch(() => route.query.project, (id) => {
  if (!busy.value)
    void load(String(id ?? ''))
})
</script>

<template>
  <AppHeader title="Команда" :on-menu-click="openSidebar">
    <template #right>
      <Button variant="ghost" size="icon" aria-label="Обновить команду" :disabled="busy" @click="run()">
        <RefreshCw />
      </Button>
    </template>
  </AppHeader>
  <PageContainer class="max-w-4xl space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <select v-if="dashboard.projects.length" :value="project" class="max-w-full flex-1 sm:max-w-sm" :class="[formClass]" :disabled="busy" aria-label="Проект" @change="changeProject(($event.target as HTMLSelectElement).value)">
        <option v-for="p in dashboard.projects" :key="p.id" :value="p.id">
          {{ p.title }}{{ p.userId !== dashboard.userId ? ' · общий' : '' }}{{ p.pending ? ` · на согласовании ${p.pending}` : '' }}
        </option>
      </select>
      <details class="w-full text-sm sm:w-auto">
        <summary class="cursor-pointer text-primary">
          Вступить по коду
        </summary>
        <form class="mt-2 flex gap-2" @submit.prevent="join">
          <Input v-model="code" placeholder="Код приглашения" required />
          <Button :disabled="busy">
            Вступить
          </Button>
        </form>
      </details>
    </div>
    <nav class="flex gap-4 overflow-x-auto border-b" aria-label="Команда">
      <button v-for="name in tabs" :key="name" :aria-pressed="tab === name" class="shrink-0 border-b-2 pb-2 text-sm font-medium" :class="tab === name ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'" @click="tab = name; info = ''; error = ''">
        {{ name }}<span v-if="name === 'Согласования' && pending.length" class="ml-1 rounded bg-primary/15 px-1.5 text-primary">{{ pending.length }}</span>
      </button>
    </nav>
    <p v-if="error" class="text-sm text-destructive" role="alert">
      {{ error }}
    </p>
    <p v-if="info" class="text-sm text-primary" role="status">
      {{ info }}
    </p>
    <AgentPanel v-if="tab === 'Мои агенты'" :agents="dashboard.agents" @refresh="load()" />
    <p v-else-if="!team" class="text-sm text-muted-foreground">
      Создайте проект или вступите в него по коду приглашения.
    </p>
    <template v-else>
      <section v-if="tab === 'Участники'" class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-semibold">
            Участники · {{ team.members.length }}
          </h2>
          <Button v-if="team.isOwner" variant="outline" size="sm" :disabled="busy" @click="generate">
            Создать приглашение
          </Button>
        </div>
        <div v-if="invite" class="space-y-2 rounded-xl border p-4 text-sm">
          <p>Передайте код одному участнику. Действует сутки, новый код заменяет старый. Участник увидит задачи проекта и историю предложений.</p>
          <Input :model-value="invite" readonly aria-label="Код приглашения" @focus="($event.target as HTMLInputElement).select()" />
        </div>
        <div v-for="m in team.members" :key="m.id" class="flex items-center gap-3 border-b pb-3 text-sm">
          <span class="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted"><component :is="m.kind === 'user' ? UserRound : Bot" class="size-4" /></span>
          <div class="min-w-0 flex-1">
            <div class="truncate font-medium">
              {{ m.name }}{{ m.id === me ? ' · вы' : '' }}{{ m.executor ? '' : ' · без назначения задач' }}
            </div>
            <div class="text-xs text-muted-foreground">
              {{ m.kind === 'agent' ? `Агент · ${memberName(`user:${m.ownerId}`)}` : m.ownerId === team.ownerId ? 'Владелец' : 'Участник' }}{{ m.active ? '' : ' · пауза' }}
            </div>
          </div>
          <Button v-if="m.id !== `user:${team.ownerId}` && (team.isOwner || m.ownerId === dashboard.userId)" size="sm" variant="ghost" :disabled="busy" @click="remove(m)">
            {{ m.id === me ? 'Выйти' : 'Убрать' }}
          </Button>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Button v-for="a in available" :key="a.id" size="sm" variant="outline" :disabled="busy" @click="run(() => api.post(`${base}/agents/${a.id}`))">
            Добавить · {{ a.name }}
          </Button>
          <Button variant="ghost" size="sm" @click="tab = 'Мои агенты'">
            <Bot />Мои агенты
          </Button>
        </div>
        <p v-if="!team.isOwner" class="text-xs text-muted-foreground">
          Владелец проекта активирует добавленных вами агентов.
        </p>
        <details v-for="s in team.seats" :key="s.agentId" class="rounded-xl border p-4 text-sm">
          <summary class="cursor-pointer font-medium">
            {{ seatName(s) }} · права и пробуждение
          </summary>
          <fieldset class="mt-3 space-y-3" :disabled="busy || !team.isOwner">
            <label class="flex items-center gap-2"><input v-model="s.paused" type="checkbox">Приостановить в проекте</label>
            <label class="flex items-center gap-2"><input v-model="s.executor" type="checkbox">Может быть исполнителем задач</label>
            <p v-if="!s.executor" class="text-xs text-muted-foreground">
              При сохранении текущие назначения будут сняты. Агент не сможет брать, править или завершать задачи.
            </p>
            <label v-for="(label, key) in operations" :key="key" class="flex flex-wrap items-center justify-between gap-1">
              {{ label }}
              <select v-model="s.permissions[key]" :disabled="!s.executor && ['claim', 'complete', 'edit'].includes(key)" :class="formClass">
                <option value="allow">Разрешено</option>
                <option value="review">Согласование</option>
                <option value="deny">Запрещено</option>
              </select>
            </label>
            <label class="flex items-center gap-2"><input v-model="s.notifyFree" type="checkbox" :disabled="!s.executor || s.permissions.claim === 'deny'">Будить при создании свободных задач</label>
            <p class="text-xs text-muted-foreground">
              Изменения состава и прав делают ожидающие предложения устаревшими.
            </p>
            <Button v-if="team.isOwner" size="sm" @click="run(() => api.put(`${base}/agents/${s.agentId}`, s), 'Права сохранены')">
              Сохранить права
            </Button>
          </fieldset>
          <Button v-if="team.isOwner || s.ownerId === dashboard.userId" class="mt-3" variant="outline" size="sm" :disabled="busy" @click="wake(s, false)">
            Разбудить
          </Button>
        </details>
      </section>
      <section v-if="tab === 'Задачи'" class="space-y-3">
        <h2 class="font-semibold">
          Открытые задачи · {{ team.tasks.length }}
        </h2>
        <div v-for="t in team.tasks" :key="t.id" class="flex flex-wrap items-center gap-2 border-b pb-3 text-sm">
          <div class="min-w-44 flex-1 break-words">
            <RouterLink v-if="team.isOwner" :to="`/tasks/${t.id}`" class="hover:text-primary">
              {{ t.title }}
            </RouterLink>
            <strong v-else>{{ t.title }}</strong>
            <p class="whitespace-pre-wrap text-xs text-muted-foreground">
              {{ t.description }}
            </p>
          </div>
          <select v-if="team.isOwner && (enabled.length > 1 || t.assigneeId)" :value="t.assigneeId ?? ''" class="max-w-full" :class="[formClass]" :disabled="busy" :aria-label="`Исполнитель · ${t.title}`" @change="setAssignee(t, ($event.target as HTMLSelectElement).value)">
            <option value="">
              Без исполнителя
            </option>
            <option v-for="m in team.members.filter(m => (m.active && m.executor) || m.id === t.assigneeId)" :key="m.id" :value="m.id" :disabled="!m.active || enabled.length < 2">
              {{ m.name }}{{ m.kind === 'agent' ? ' · агент' : '' }}
            </option>
          </select>
          <template v-else-if="!team.isOwner">
            <span v-if="t.assigneeId" class="text-xs text-muted-foreground">{{ memberName(t.assigneeId) }}</span>
            <Button v-if="t.assigneeId === me" size="sm" :disabled="busy" @click="finish(t)">
              Завершить
            </Button>
            <Button v-if="!t.assigneeId || t.assigneeId === me" variant="outline" size="sm" :disabled="busy" @click="setAssignee(t, t.assigneeId ? '' : me)">
              {{ t.assigneeId ? 'Снять с себя' : 'Взять задачу' }}
            </Button>
          </template>
        </div>
      </section>
      <section v-if="tab === 'Конституция'" class="space-y-4 text-sm">
        <h2 class="font-semibold">
          Конституция проекта · версия {{ team.constitutions[0]?.version ?? 0 }}
        </h2>
        <p class="text-muted-foreground">
          Опишите правила постановки, оформления и приоритизации задач. Агент получит их через MCP. Обязательное согласование задаётся в его правах.
        </p>
        <textarea v-model="draft" :disabled="!team.isOwner" class="w-full rounded-xl border bg-background p-4" maxlength="30000" rows="12" aria-label="Правила проекта" placeholder="Новые задачи помещаем в бэклог. В описании указываем критерии приёмки…" />
        <Button v-if="team.isOwner" :disabled="busy || draft === (team.constitutions[0]?.text ?? '')" @click="run(() => api.put(`${base}/constitution`, { text: draft, revision: team!.revision }), 'Новая версия опубликована')">
          Опубликовать версию
        </Button>
        <p v-if="pending.length" class="text-muted-foreground">
          После публикации текущие предложения потребуют повторной подачи.
        </p>
        <details v-for="v in team.constitutions.slice(1)" :key="v.version">
          <summary class="cursor-pointer">
            Версия {{ v.version }} · {{ new Date(v.date).toLocaleString() }}
          </summary>
          <p class="whitespace-pre-wrap break-words py-2">
            {{ v.text }}
          </p>
        </details>
      </section>
      <section v-if="tab === 'Согласования'" class="space-y-3">
        <h2 class="font-semibold">
          Ожидают решения · {{ pending.length }}
        </h2>
        <ReviewCard v-for="p in pending" :key="p.id" :request="p" :members="team.members" :editable="team.isOwner" :busy="busy" @decide="(indices, feedback) => decide(p.id, indices, feedback)" />
        <h2 class="pt-3 font-semibold">
          История действий
        </h2>
        <ReviewCard v-for="p in team.requests.filter(p => p.status !== 'pending')" :key="p.id" :request="p" :members="team.members" :editable="false" :busy="busy" />
      </section>
      <section v-if="tab === 'Вебхуки'" class="space-y-4 text-sm">
        <h2 class="font-semibold">
          Сигналы агентам
        </h2>
        <p class="text-muted-foreground">
          Укажите адрес приёмника в «Моих агентах». Проверка отправляет подписанный сигнал agent.test. Результат доставки появится здесь.
        </p>
        <Button v-for="s in team.seats.filter(s => team!.isOwner || s.ownerId === dashboard.userId)" :key="s.agentId" class="mr-2" size="sm" variant="outline" :disabled="busy" @click="wake(s, true)">
          Проверить · {{ seatName(s) }}
        </Button>
        <div v-for="s in team.signals" :key="s.id" class="flex flex-wrap justify-between gap-2 border-t pt-3">
          <div>
            {{ memberName(`agent:${s.agentId}`) }} · {{ events[s.type] }}<p class="text-xs text-muted-foreground">
              {{ new Date(s.createdAt).toLocaleString() }}
            </p>
          </div>
          <div>
            {{ deliveries[s.status] }}<p class="text-xs text-muted-foreground">
              {{ s.outcome }} · попыток {{ s.attempts }}
            </p>
          </div>
        </div>
      </section>
    </template>
  </PageContainer>
</template>
