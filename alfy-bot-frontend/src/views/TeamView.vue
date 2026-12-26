<script setup lang="ts">
import type { Dashboard, Member, Seat, SharedTask, Team } from '@/features/team/model'
import { BookOpen, Bot, ChevronDown, ClipboardCheck, Folder, ListChecks, LogIn, RefreshCw, Users, Webhook } from 'lucide-vue-next'
import { computed, inject, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '@/api/client'
import AppHeader from '@/components/AppHeader.vue'
import PageContainer from '@/components/PageContainer.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useConfirm } from '@/composables/useConfirm'
import AgentPanel from '@/features/team/AgentPanel.vue'
import { approvalCount } from '@/features/team/approval-count'
import AssigneeMenu from '@/features/team/AssigneeMenu.vue'
import { explain, teamDate } from '@/features/team/model'
import ReviewCard from '@/features/team/ReviewCard.vue'
import TeamMembers from '@/features/team/TeamMembers.vue'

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
const history = computed(() => team.value?.requests.filter(r => r.status !== 'pending') ?? [])
const selected = computed(() => dashboard.value.projects.find(p => p.id === project.value))
const joining = ref(false)
const loading = ref(true)
const version = ref<number>()
const available = computed(() => dashboard.value.agents.filter(a => !team.value?.seats.some(s => s.agentId === a.id)))
const tabs = { 'Участники': Users, 'Задачи': ListChecks, 'Согласования': ClipboardCheck, 'Конституция': BookOpen, 'Вебхуки': Webhook, 'Мои агенты': Bot }
const deliveries: Record<string, string> = { pending: 'В очереди', sent: 'Доставлено', failed: 'Ошибка', cancelled: 'Отменено', skipped: 'Без вебхука' }
const events: Record<string, string> = { 'task.assigned': 'Назначение', 'task.available': 'Новая задача', 'approval.decided': 'Решение', 'agent.wake': 'Пробуждение', 'agent.test': 'Проверка', 'rules.changed': 'Правила изменены' }
const memberName = (id: string) => team.value?.members.find(p => p.id === id)?.name ?? 'Бывший участник'
const seatName = (s: Seat) => memberName(`agent:${s.agentId}`)
const me = computed(() => `user:${dashboard.value.userId}`)
let sequence = 0

async function load(id = project.value) {
  const n = ++sequence
  loading.value = true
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
      version.value = undefined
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
  finally {
    if (n === sequence)
      loading.value = false
  }
}

async function savePermissions(seat: Seat) {
  busy.value = true
  error.value = ''
  info.value = ''
  try {
    await api.put(`${base.value}/agents/${seat.agentId}`, seat)
    info.value = 'Права сохранены'
    await load()
  }
  catch (e) { throw new Error(explain(e)) }
  finally { busy.value = false }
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
    joining.value = false
    tab.value = 'Участники'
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
  const title = m.kind === 'agent' ? 'Убрать агента из проекта?' : m.id === me.value ? 'Выйти из проекта?' : 'Исключить участника?'
  const message = m.kind === 'agent' ? 'Агент потеряет доступ и назначения в этом проекте.' : 'Участник потеряет доступ вместе со своими агентами. Назначения будут сняты.'
  if (await confirm({ title, message, confirmText: m.id === me.value ? 'Выйти' : 'Убрать', variant: 'destructive' }))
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
watch(tab, () => {
  info.value = ''
  error.value = ''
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
      <Button variant="ghost" size="icon" class="max-sm:size-11" aria-label="Обновить команду" :disabled="busy || loading" @click="run()">
        <RefreshCw :class="{ 'motion-safe:animate-spin': loading }" />
      </Button>
    </template>
  </AppHeader>
  <PageContainer class="@container max-w-4xl space-y-5">
    <div class="flex items-center justify-between gap-2">
      <DropdownMenu v-if="selected">
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" class="-ml-2 h-11 min-w-0 shrink gap-2 px-2 text-base font-semibold sm:text-xl" :disabled="busy" aria-label="Проект">
            <Folder class="size-5 text-primary" />
            <span class="truncate">{{ selected.title }}</span>
            <ChevronDown class="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent class="w-80 max-w-[90vw]">
          <DropdownMenuRadioGroup :model-value="project" @update:model-value="typeof $event === 'string' && changeProject($event)">
            <DropdownMenuRadioItem v-for="p in dashboard.projects" :key="p.id" :value="p.id" class="min-h-11 cursor-pointer sm:min-h-9">
              <span class="min-w-0 break-words">{{ p.title }}{{ p.userId !== dashboard.userId ? ' · общий' : '' }}</span>
              <Badge v-if="p.pending" class="ml-auto">
                {{ p.pending }}
              </Badge>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog v-model:open="joining">
        <DialogTrigger as-child>
          <Button variant="outline" :disabled="busy" class="max-sm:h-11" aria-label="Вступить по коду" @click="error = ''">
            <LogIn /><span>Вступить<span class="hidden sm:inline"> по коду</span></span>
          </Button>
        </DialogTrigger>
        <DialogContent class="w-[calc(100%-2rem)] max-w-sm rounded-xl">
          <DialogHeader>
            <DialogTitle>Вступить в проект</DialogTitle>
            <DialogDescription>Введите одноразовый код от владельца проекта.</DialogDescription>
          </DialogHeader>
          <form class="grid gap-4" @submit.prevent="join">
            <Input v-model="code" placeholder="Код приглашения" aria-label="Код приглашения" class="max-sm:h-11" required />
            <p v-if="error" class="text-sm text-destructive" role="alert">
              {{ error }}
            </p>
            <Button :disabled="busy || !code.trim()" class="max-sm:h-11">
              Вступить
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
    <Tabs v-model="tab" activation-mode="manual" class="gap-6">
      <TabsList class="grid h-auto w-full grid-cols-2 gap-1 p-1 @[20rem]:grid-cols-3 @[49rem]:flex" aria-label="Команда">
        <TabsTrigger v-for="(icon, name) in tabs" :key="name" :value="name" class="relative min-h-14 min-w-0 cursor-pointer flex-col gap-1 px-1 text-xs data-[state=active]:text-primary dark:data-[state=active]:text-primary @[49rem]:min-h-9 @[49rem]:flex-auto @[49rem]:flex-row @[49rem]:gap-1.5 @[49rem]:px-2 @[49rem]:text-sm">
          <component :is="icon" />
          {{ name }}
          <Badge v-if="name === 'Согласования' && pending.length" class="absolute top-1 right-1 h-5 min-w-5 justify-center px-1 text-xs @[49rem]:static">
            {{ pending.length }}
          </Badge>
        </TabsTrigger>
      </TabsList>
      <p v-if="error && !joining" class="text-sm text-destructive" role="alert">
        {{ error }}
      </p>
      <p v-if="info" class="text-sm text-primary" role="status">
        {{ info }}
      </p>
      <TabsContent value="Мои агенты">
        <AgentPanel :agents="dashboard.agents" @refresh="load()" />
      </TabsContent>
      <p v-if="!team && tab !== 'Мои агенты' && !error" class="text-sm text-muted-foreground">
        {{ loading ? 'Загрузка команды…' : 'Создайте проект или вступите в него по коду приглашения.' }}
      </p>
      <template v-if="team">
        <TabsContent value="Участники">
          <TeamMembers
            :team="team" :user-id="dashboard.userId" :available="available" :busy="busy" :invite="invite" :save="savePermissions"
            @generate="generate" @remove="remove" @agents="tab = 'Мои агенты'" @wake="wake($event, false)" @attach="a => run(() => api.post(`${base}/agents/${a.id}`))"
          />
        </TabsContent>
        <TabsContent value="Задачи">
          <h2 class="mb-3 flex items-center gap-2 font-semibold">
            Открытые задачи <Badge variant="secondary">
              {{ team.tasks.length }}
            </Badge>
          </h2>
          <p v-if="!team.tasks.length" class="text-sm text-muted-foreground">
            В проекте нет открытых задач.
          </p>
          <div v-else class="divide-y divide-border rounded-xl border border-border px-4 text-sm">
            <div v-for="t in team.tasks" :key="t.id" class="flex flex-wrap items-center gap-3 py-4">
              <div class="min-w-0 flex-1 basis-48 break-words">
                <RouterLink v-if="team.isOwner" :to="`/tasks/${t.id}`" class="font-medium hover:text-primary">
                  {{ t.title }}
                </RouterLink>
                <span v-else class="font-medium">{{ t.title }}</span>
                <p v-if="t.description" class="mt-1 whitespace-pre-wrap text-muted-foreground">
                  {{ t.description }}
                </p>
              </div>
              <div v-if="team.isOwner" class="empty:hidden w-full sm:w-52">
                <AssigneeMenu :members="team.members" :selected="t.assigneeId" :disabled="busy" :label="`Исполнитель · ${t.title}`" @change="setAssignee(t, $event)" />
              </div>
              <template v-else>
                <span v-if="t.assigneeId" class="min-w-0 break-words text-muted-foreground">{{ memberName(t.assigneeId) }}</span>
                <Button v-if="t.assigneeId === me" class="max-sm:h-11" :disabled="busy" @click="finish(t)">
                  Завершить
                </Button>
                <Button v-if="!t.assigneeId || t.assigneeId === me" variant="outline" class="max-sm:h-11" :disabled="busy" @click="setAssignee(t, t.assigneeId ? '' : me)">
                  {{ t.assigneeId ? 'Снять с себя' : 'Взять задачу' }}
                </Button>
              </template>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="Конституция" class="space-y-4 text-sm">
          <h2 class="flex flex-wrap items-center gap-2 text-base font-semibold">
            Конституция проекта <Badge v-if="team.constitutions[0]" variant="secondary">
              Версия {{ team.constitutions[0].version }}
            </Badge>
          </h2>
          <p class="max-w-prose text-muted-foreground">
            Опишите, как ставить задачи и выбирать приоритет. Агент получит правила через MCP. Обязательное согласование задаётся в правах агента.
          </p>
          <Textarea v-model="draft" :readonly="!team.isOwner" class="resize-y leading-relaxed" maxlength="30000" rows="10" aria-label="Правила проекта" placeholder="Новые задачи помещаем в бэклог. В описании указываем критерии приёмки…" />
          <p v-if="pending.length && team.isOwner" class="text-muted-foreground">
            После публикации агентам придётся заново отправить предложения, ожидающие согласования.
          </p>
          <Button v-if="team.isOwner" class="max-sm:h-11" :disabled="busy || draft === (team.constitutions[0]?.text ?? '')" @click="run(() => api.put(`${base}/constitution`, { text: draft, revision: team!.revision }), 'Новая версия опубликована')">
            Опубликовать версию
          </Button>
          <div v-if="team.constitutions.length > 1">
            <h3 class="mb-2 font-semibold">
              Предыдущие версии
            </h3>
            <div v-for="v in team.constitutions.slice(1)" :key="v.version">
              <Button variant="ghost" class="max-sm:h-11" :aria-expanded="version === v.version" @click="version = version === v.version ? undefined : v.version">
                <ChevronDown :class="{ 'rotate-180': version === v.version }" />Версия {{ v.version }} · {{ teamDate(v.date) }}
              </Button>
              <p v-if="version === v.version" class="whitespace-pre-wrap break-words rounded-lg bg-muted p-4">
                {{ v.text }}
              </p>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="Согласования" class="space-y-4">
          <h2 class="flex items-center gap-2 font-semibold">
            Ожидают решения <Badge variant="secondary">
              {{ pending.length }}
            </Badge>
          </h2>
          <p v-if="!pending.length" class="text-sm text-muted-foreground">
            Здесь появятся предложения агентов, требующие согласования.
          </p>
          <ReviewCard v-for="p in pending" :key="p.id" :request="p" :members="team.members" :editable="team.isOwner" :busy="busy" @decide="(indices, feedback) => decide(p.id, indices, feedback)" />
          <h2 v-if="history.length" class="pt-3 font-semibold">
            История действий
          </h2>
          <ReviewCard v-for="p in history" :key="p.id" :request="p" :members="team.members" :editable="false" :busy="busy" />
        </TabsContent>
        <TabsContent value="Вебхуки" class="space-y-4 text-sm">
          <h2 class="text-base font-semibold">
            Сигналы агентам
          </h2>
          <p class="max-w-prose text-muted-foreground">
            Возьмите входящий HTTPS-адрес у сервиса, который запускает агента. Укажите его в «Мои агенты → Изменить». Приёмник должен проверить подпись Alfy и запустить агента для чтения задач через MCP.
          </p>
          <Button variant="outline" class="max-sm:h-11" @click="tab = 'Мои агенты'">
            <Bot />Настроить агента
          </Button>
          <template v-if="team.seats.length">
            <p class="text-muted-foreground">
              Проверка отправляет тестовый сигнал agent.test. Результат появится в журнале.
            </p>
            <div class="flex flex-wrap gap-2">
              <Button v-for="s in team.seats.filter(s => team!.isOwner || s.ownerId === dashboard.userId)" :key="s.agentId" class="max-w-full max-sm:h-11" variant="outline" :disabled="busy || !team.members.some(m => m.id === `agent:${s.agentId}` && m.active)" @click="wake(s, true)">
                <Webhook /><span class="truncate">Проверить · {{ seatName(s) }}</span>
              </Button>
            </div>
          </template>
          <h3 class="font-semibold">
            Журнал доставки
          </h3>
          <p v-if="!team.signals.length" class="text-muted-foreground">
            Сигналов пока нет.
          </p>
          <div v-else class="divide-y divide-border rounded-xl border border-border px-4">
            <div v-for="s in team.signals" :key="s.id" class="flex flex-wrap items-center justify-between gap-2 py-3">
              <div class="min-w-0 break-words">
                <p class="font-medium">
                  {{ memberName(`agent:${s.agentId}`) }} · {{ events[s.type] }}
                </p>
                <time class="text-xs text-muted-foreground" :datetime="s.createdAt">{{ teamDate(s.createdAt) }}</time>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-xs text-muted-foreground">{{ s.outcome ? `${s.outcome} · ` : '' }}Попыток {{ s.attempts }}</span>
                <Badge :variant="s.status === 'failed' ? 'destructive' : 'secondary'">
                  {{ deliveries[s.status] }}
                </Badge>
              </div>
            </div>
          </div>
        </TabsContent>
      </template>
    </Tabs>
  </PageContainer>
</template>
