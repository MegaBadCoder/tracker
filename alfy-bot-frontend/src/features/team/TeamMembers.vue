<script setup lang="ts">
import type { Agent, Member, Seat, Team } from './model'
import { BellRing, Bot, Ellipsis, LogOut, Plus, Trash2, UserPlus } from 'lucide-vue-next'
import { computed } from 'vue'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import AgentPermissions from './AgentPermissions.vue'

const props = defineProps<{ team: Team, userId: number, available: Agent[], busy: boolean, invite: string, save: (seat: Seat) => Promise<void> }>()
defineEmits<{ generate: [], remove: [member: Member], attach: [agent: Agent], agents: [], wake: [seat: Seat] }>()
const people = computed(() => props.team.members.filter(m => m.kind === 'user'))
const bots = computed(() => props.team.seats.flatMap((seat) => {
  const member = props.team.members.find(m => m.id === `agent:${seat.agentId}`)
  return member ? [{ member, seat, owner: people.value.find(m => m.ownerId === seat.ownerId) }] : []
}))
</script>

<template>
  <section class="space-y-7 text-sm">
    <div>
      <div class="mb-3 flex items-center justify-between gap-2">
        <h2 class="flex items-center gap-2 text-base font-semibold">
          Участники <Badge variant="secondary">
            {{ people.length }}
          </Badge>
        </h2>
        <Button v-if="team.isOwner" :disabled="busy" class="max-sm:h-11" @click="$emit('generate')">
          <UserPlus />Пригласить
        </Button>
      </div>
      <div v-if="invite" class="mb-3 space-y-2 rounded-xl bg-muted p-4">
        <p>Передайте код одному участнику. Он увидит задачи и историю предложений. Код действует сутки, новый заменяет предыдущий.</p>
        <Input :model-value="invite" readonly aria-label="Код приглашения" class="bg-background font-mono" @focus="($event.target as HTMLInputElement).select()" />
      </div>
      <div class="divide-y divide-border rounded-xl border border-border px-4">
        <div v-for="m in people" :key="m.id" class="flex items-center gap-3 py-3">
          <Avatar class="size-10">
            <AvatarFallback>{{ m.name.split(/\s+/).slice(0, 2).map(n => n[0]).join('').toUpperCase() }}</AvatarFallback>
          </Avatar>
          <div class="min-w-0 flex-1">
            <div class="break-words font-medium">
              {{ m.name }}<span v-if="m.ownerId === userId" class="text-muted-foreground"> · вы</span>
            </div>
            <div class="text-xs text-muted-foreground">
              {{ m.ownerId === team.ownerId ? 'Владелец проекта' : 'Участник' }}
            </div>
          </div>
          <Button v-if="m.ownerId !== team.ownerId && (team.isOwner || m.ownerId === userId)" variant="ghost" size="icon" class="text-muted-foreground max-sm:size-11" :aria-label="m.ownerId === userId ? 'Выйти из проекта' : `Исключить · ${m.name}`" :disabled="busy" @click="$emit('remove', m)">
            <LogOut v-if="m.ownerId === userId" /><Trash2 v-else />
          </Button>
        </div>
      </div>
    </div>
    <div>
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 class="flex items-center gap-2 text-base font-semibold">
          Агенты проекта <Badge variant="secondary">
            {{ bots.length }}
          </Badge>
        </h2>
        <DropdownMenu v-if="available.length">
          <DropdownMenuTrigger as-child>
            <Button variant="outline" class="max-sm:h-11" :disabled="busy">
              <Plus />Добавить<span class="hidden sm:inline"> агента</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem v-for="a in available" :key="a.id" class="min-h-11 cursor-pointer sm:min-h-9" @select="$emit('attach', a)">
              <Bot /><span class="min-w-0 break-words">{{ a.name }}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button v-else variant="outline" class="max-sm:h-11" @click="$emit('agents')">
          <Bot />Мои агенты
        </Button>
      </div>
      <p v-if="!team.isOwner" class="mb-3 text-muted-foreground">
        Владелец проекта активирует добавленных вами агентов.
      </p>
      <div v-if="bots.length" class="divide-y divide-border rounded-xl border border-border px-3 sm:px-4">
        <div v-for="{ member, seat, owner } in bots" :key="member.id" class="flex items-center gap-2 py-3 sm:gap-3">
          <Avatar class="size-10 rounded-xl">
            <AvatarFallback class="rounded-xl bg-primary/10 text-primary">
              <Bot class="size-5" />
            </AvatarFallback>
          </Avatar>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="min-w-0 break-words font-medium">{{ member.name }}</span>
              <Badge v-if="!member.active" variant="secondary">
                На паузе
              </Badge>
              <Badge v-else-if="!member.executor" variant="secondary">
                Без задач
              </Badge>
            </div>
            <div class="break-words text-xs text-muted-foreground">
              {{ owner?.ownerId === userId ? 'Ваш агент' : `Владелец · ${owner?.name}` }}
            </div>
          </div>
          <AgentPermissions :seat="seat" :name="member.name" :editable="team.isOwner" :busy="busy" :save="save" />
          <DropdownMenu v-if="team.isOwner || seat.ownerId === userId">
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" size="icon" class="max-sm:size-11" :aria-label="`Действия · ${member.name}`" :disabled="busy">
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem class="min-h-11 cursor-pointer sm:min-h-9" :disabled="!member.active" @select="$emit('wake', seat)">
                <BellRing />Разбудить
              </DropdownMenuItem>
              <DropdownMenuItem class="min-h-11 cursor-pointer text-destructive sm:min-h-9" @select="$emit('remove', member)">
                <Trash2 />Убрать из проекта
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div v-else class="flex items-start gap-3 rounded-xl bg-muted/60 p-4">
        <Bot class="size-5 shrink-0 text-primary" />
        <div>
          <h3 class="font-medium">
            В проекте пока нет агентов
          </h3>
          <p class="mt-1 text-muted-foreground">
            {{ available.length ? 'Добавьте своего агента и настройте его права в проекте.' : 'Создайте профиль в «Моих агентах», затем добавьте его сюда.' }}
          </p>
        </div>
      </div>
    </div>
  </section>
</template>
