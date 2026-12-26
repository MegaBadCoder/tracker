<script setup lang="ts">
import type { Agent } from './model'
import { Bot, Ellipsis, KeyRound, Pause, Play, Plus } from 'lucide-vue-next'
import { ref } from 'vue'
import { api } from '@/api/client'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useConfirm } from '@/composables/useConfirm'
import { resolveMcpUrl } from '@/features/mcp/lib/connection-guide'
import { explain } from './model'

defineProps<{ agents: Agent[] }>()
const emit = defineEmits<{ refresh: [] }>()
const { confirm } = useConfirm()
const blank = () => ({ id: '', name: '', instructions: '', webhook: '', paused: false })
const form = ref<Agent | null>(null)
const keys = ref<{ token?: string, signingKey?: string }>({})
let endpoint = ''
try {
  endpoint = resolveMcpUrl(import.meta.env.VITE_MCP_URL, window.location.origin)
}
catch {
  endpoint = 'Проверьте адрес сервера MCP в настройках'
}
const busy = ref(false)
const error = ref('')

function edit(agent: Agent) {
  error.value = ''
  form.value = { ...agent }
}

async function change(a: Agent, op: 'save' | 'rotate' | 'pause') {
  if (busy.value)
    return
  if (op === 'rotate' && !await confirm({ title: 'Заменить ключи?', message: 'Старый токен и ключ подписи перестанут действовать во всех проектах.', confirmText: 'Заменить', variant: 'destructive' }))
    return
  busy.value = true
  error.value = ''
  const base = '/teams/agents'
  const path = `${base}/${a.id}`
  const body = { name: a.name, webhook: a.webhook.trim(), instructions: a.instructions }
  try {
    const result = op === 'rotate'
      ? await api.post(`${path}/rotate`)
      : op === 'pause'
        ? await api.patch(path, { paused: !a.paused })
        : a.id ? await api.put(path, body) : await api.post(base, body)
    if (op !== 'pause') {
      keys.value = { token: result.data.token, signingKey: result.data.signingKey }
      form.value = null
    }
    emit('refresh')
  }
  catch (e) { error.value = explain(e) }
  finally { busy.value = false }
}
</script>

<template>
  <section class="space-y-4 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-base font-semibold">
        Мои агенты
      </h2>
      <Button class="max-sm:h-11" :disabled="busy" @click="edit(blank())">
        <Plus />Создать агента
      </Button>
    </div>
    <p class="max-w-prose text-muted-foreground">
      Профиль агента доступен во всех ваших проектах. Добавьте его в нужный проект на вкладке «Участники» и настройте права.
    </p>
    <div v-if="keys.token || keys.signingKey" class="space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-4" role="status">
      <h3 class="font-semibold">
        Сохраните ключи. Повторно они не показываются.
      </h3>
      <p class="break-words">
        Сервер MCP · {{ endpoint }}
      </p>
      <label v-if="keys.token" class="grid gap-1.5">Токен агента для MCP<Input readonly class="font-mono" :model-value="keys.token" @focus="($event.target as HTMLInputElement).select()" /></label>
      <label v-if="keys.signingKey" class="grid gap-1.5">Ключ проверки подписи для приёмника вебхука<Input readonly class="font-mono" :model-value="keys.signingKey" @focus="($event.target as HTMLInputElement).select()" /></label>
      <Button class="max-sm:h-11" @click="keys = {}">
        Сохранил
      </Button>
    </div>
    <Sheet :open="!!form" @update:open="v => { if (!v && !busy) { form = null; error = '' } }">
      <SheetContent v-if="form" class="w-full overflow-y-auto border-border px-5 pb-6 sm:max-w-md">
        <SheetHeader class="px-0 pb-0 pr-6 text-left">
          <SheetTitle>{{ form.id ? 'Настройки агента' : 'Создать агента' }}</SheetTitle>
          <SheetDescription>Инструкции и способ запуска общие для всех проектов агента.</SheetDescription>
        </SheetHeader>
        <form class="space-y-5" @submit.prevent="change(form, 'save')">
          <label class="grid gap-2 text-sm font-medium">Имя<Input v-model="form.name" maxlength="64" required placeholder="Джон" class="max-sm:h-11" /></label>
          <label class="grid gap-2 text-sm font-medium">Инструкции для агента<Textarea v-model="form.instructions" rows="5" maxlength="8000" placeholder="Опишите роль и обязанности" class="font-normal" /></label>
          <div class="space-y-2">
            <label class="grid gap-2 text-sm font-medium">Вебхук пробуждения · необязательно<Input v-model="form.webhook" type="url" maxlength="1024" placeholder="https://agent.example.com/alfy" aria-describedby="webhook-help" class="max-sm:h-11" /></label>
            <div id="webhook-help" class="space-y-2 text-sm text-muted-foreground">
              <p>Вставьте входящий URL сервиса, который запускает агента. Если агент сам проверяет задачи по расписанию, оставьте поле пустым.</p>
              <p>Нужен публичный HTTPS-адрес на порту 443. Не добавляйте токен MCP в URL. После сохранения нового адреса передайте приёмнику новый ключ подписи.</p>
            </div>
          </div>
          <p v-if="error" role="alert" class="text-sm text-destructive">
            {{ error }}
          </p>
          <div class="flex flex-wrap gap-2">
            <Button type="submit" class="max-sm:h-11" :disabled="busy || !form.name.trim()">
              {{ form.id ? 'Сохранить' : 'Создать и получить токен' }}
            </Button>
            <Button type="button" variant="ghost" class="max-sm:h-11" :disabled="busy" @click="form = null; error = ''">
              Отмена
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
    <p v-if="!form && error" role="alert" class="text-destructive">
      {{ error }}
    </p>
    <div v-if="agents.length" class="divide-y divide-border rounded-xl border border-border px-3 sm:px-4">
      <div v-for="a in agents" :key="a.id" class="flex items-center gap-2 py-3 sm:gap-3">
        <Avatar class="size-10 rounded-xl">
          <AvatarFallback class="rounded-xl bg-primary/10 text-primary">
            <Bot class="size-5" />
          </AvatarFallback>
        </Avatar>
        <div class="min-w-0 flex-1 break-words">
          <h3 class="font-medium">
            {{ a.name }}
          </h3>
          <p class="text-xs text-muted-foreground">
            {{ a.paused ? 'На паузе во всех проектах' : a.webhook ? 'Вебхук настроен' : 'Без вебхука' }}
          </p>
        </div>
        <Button size="sm" class="max-sm:h-11" variant="outline" :disabled="busy" @click="edit(a)">
          Изменить
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="icon" class="max-sm:size-11" :disabled="busy" :aria-label="`Действия · ${a.name}`">
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem class="min-h-11 cursor-pointer sm:min-h-9" @select="change(a, 'pause')">
              <Play v-if="a.paused" /><Pause v-else />{{ a.paused ? 'Включить' : 'Пауза' }}
            </DropdownMenuItem>
            <DropdownMenuItem class="min-h-11 cursor-pointer sm:min-h-9" @select="change(a, 'rotate')">
              <KeyRound />Сменить ключи
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
    <div v-else class="flex items-start gap-3 rounded-xl bg-muted/60 p-4">
      <Bot class="size-5 shrink-0 text-primary" />
      <p>При создании агента вы получите отдельный токен MCP. Внешний сервис сможет запускать агента по расписанию или вебхуку.</p>
    </div>
  </section>
</template>
