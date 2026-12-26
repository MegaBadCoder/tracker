<script setup lang="ts">
import type { Agent } from './model'
import { Bot, Plus } from 'lucide-vue-next'
import { ref } from 'vue'
import { api } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
  <section class="space-y-4">
    <div class="flex items-center justify-between gap-2">
      <h2 class="font-semibold">
        Мои агенты
      </h2>
      <Button v-if="!form" size="sm" @click="form = blank()">
        <Plus />Создать агента
      </Button>
    </div>
    <p class="text-sm text-muted-foreground">
      Создайте агента и добавьте его в нужные проекты на вкладке «Участники». Внешний сервис запускает агента по вебхуку или расписанию.
    </p>
    <div v-if="keys.token || keys.signingKey" class="space-y-3 rounded-xl border border-primary p-4 text-sm">
      <strong>Сохраните ключи. Повторно они не показываются.</strong>
      <p>Сервер MCP · {{ endpoint }}</p>
      <label v-if="keys.token" class="block">Токен агента для MCP<Input readonly :model-value="keys.token" @focus="($event.target as HTMLInputElement).select()" /></label>
      <label v-if="keys.signingKey" class="block">Ключ проверки подписи вебхука<Input readonly :model-value="keys.signingKey" @focus="($event.target as HTMLInputElement).select()" /></label>
      <Button size="sm" @click="keys = {}">
        Сохранил
      </Button>
    </div>
    <form v-if="form" class="space-y-4 rounded-xl border p-4 text-sm" @submit.prevent="change(form, 'save')">
      <label class="block">Имя<Input v-model="form.name" maxlength="64" required placeholder="Джон" /></label>
      <label class="block">Инструкции для агента<textarea v-model="form.instructions" rows="4" maxlength="8000" class="mt-1 block w-full rounded-md border bg-background p-3" placeholder="Опишите роль и обязанности" /></label>
      <label class="block">Вебхук пробуждения · необязательно<Input v-model="form.webhook" type="url" maxlength="1024" placeholder="https://agent.example.com/alfy" /></label>
      <p class="text-xs text-muted-foreground">
        Публичный HTTPS, порт 443. При смене адреса изменится ключ подписи. Не включайте токен MCP в адрес.
      </p>
      <div class="flex gap-2">
        <Button type="submit" :disabled="busy || !form.name.trim()">
          {{ form.id ? 'Сохранить' : 'Создать и получить токен' }}
        </Button>
        <Button type="button" variant="ghost" @click="form = null">
          Отмена
        </Button>
      </div>
    </form>
    <p v-if="error" role="alert" class="text-sm text-destructive">
      {{ error }}
    </p>
    <div v-for="a in agents" :key="a.id" class="flex flex-wrap items-center gap-2 border-t py-3">
      <Bot class="size-5 text-primary" />
      <div class="min-w-36 flex-1 break-words text-sm">
        <strong>{{ a.name }}</strong>
        <div class="text-xs text-muted-foreground">
          {{ a.paused ? 'На паузе во всех проектах' : a.webhook ? 'Вебхук подключён' : 'По расписанию агента' }}
        </div>
      </div>
      <Button size="sm" variant="outline" @click="form = { ...a }">
        Изменить
      </Button>
      <Button size="sm" variant="outline" :disabled="busy" @click="change(a, 'pause')">
        {{ a.paused ? 'Включить' : 'Пауза' }}
      </Button>
      <Button size="sm" variant="ghost" :disabled="busy" @click="change(a, 'rotate')">
        Сменить ключи
      </Button>
    </div>
  </section>
</template>
