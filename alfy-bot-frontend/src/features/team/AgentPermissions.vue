<script setup lang="ts">
import type { Seat } from './model'
import { ChevronDown, SlidersHorizontal } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { operations } from './model'

const props = defineProps<{ seat: Seat, name: string, editable: boolean, busy: boolean, save: (seat: Seat) => Promise<void> }>()
const modes = { allow: 'Разрешено', review: 'Согласование', deny: 'Запрещено' }
const draft = ref<Seat>()
const permissionKeys = Object.keys(operations) as (keyof typeof operations)[]
const changed = computed(() => {
  const value = draft.value
  return value && (value.paused !== props.seat.paused || value.executor !== props.seat.executor
    || value.notifyFree !== props.seat.notifyFree
    || permissionKeys.some(key => value.permissions[key] !== props.seat.permissions[key]))
})
const open = ref(false)
const error = ref('')
function toggle(value: boolean) {
  if (props.busy)
    return
  open.value = value
  error.value = ''
  draft.value = value ? { ...props.seat, permissions: { ...props.seat.permissions } } : undefined
}
async function submit() {
  if (!draft.value || !changed.value || props.busy || !props.editable)
    return
  error.value = ''
  try {
    await props.save(draft.value)
    toggle(false)
  }
  catch (e) {
    error.value = e instanceof Error ? e.message : 'Не удалось сохранить права'
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="toggle">
    <SheetTrigger as-child>
      <Button variant="outline" size="sm" class="max-sm:h-11" :disabled="busy" :aria-label="`Права · ${name}`">
        <SlidersHorizontal />Права
      </Button>
    </SheetTrigger>
    <SheetContent v-if="draft" class="w-full gap-5 overflow-y-auto border-border px-5 pb-6 sm:max-w-md">
      <SheetHeader class="px-0 pb-0 pr-6 text-left">
        <SheetTitle class="break-words">
          Права · {{ name }}
        </SheetTitle>
        <SheetDescription>Настройки действуют только в этом проекте.</SheetDescription>
      </SheetHeader>
      <div class="divide-y divide-border text-sm">
        <label class="flex min-h-12 cursor-pointer items-center justify-between gap-3">
          Приостановить в проекте
          <Switch v-model:checked="draft.paused" :disabled="busy || !editable" />
        </label>
        <label class="flex min-h-12 cursor-pointer items-center justify-between gap-3">
          Может быть исполнителем задач
          <Switch v-model:checked="draft.executor" :disabled="busy || !editable" />
        </label>
        <p v-if="!draft.executor" class="py-3 text-sm text-muted-foreground">
          При сохранении текущие назначения будут сняты. Агент не сможет брать, менять или завершать свои задачи.
        </p>
        <label class="flex min-h-12 cursor-pointer items-center justify-between gap-3 py-2">
          Будить при появлении свободных задач
          <Switch :checked="draft.executor && draft.permissions.claim !== 'deny' && draft.notifyFree" :disabled="busy || !editable || !draft.executor || draft.permissions.claim === 'deny'" @update:checked="draft.notifyFree = $event" />
        </label>
      </div>
      <div class="space-y-2">
        <h3 class="text-sm font-semibold">
          Действия с задачами
        </h3>
        <div v-for="(label, key) in operations" :key="key" class="flex items-center justify-between gap-2 text-sm">
          <span>{{ label }}</span>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button variant="outline" class="w-36 justify-between px-2 max-sm:h-11" :aria-label="label" :disabled="busy || !editable || (!draft.executor && ['claim', 'complete', 'edit'].includes(key))">
                {{ modes[draft.permissions[key]] }}<ChevronDown class="text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-44">
              <DropdownMenuRadioGroup :model-value="draft.permissions[key]" @update:model-value="draft.permissions[key] = $event as keyof typeof modes">
                <DropdownMenuRadioItem v-for="(title, mode) in modes" :key="mode" :value="mode" class="min-h-11 cursor-pointer sm:min-h-9">
                  {{ title }}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <template v-if="editable">
        <p class="text-sm text-muted-foreground">
          После сохранения прав агентам придётся заново отправить все предложения, ожидающие согласования.
        </p>
        <p v-if="error" class="text-sm text-destructive" role="alert">
          {{ error }}
        </p>
        <Button class="max-sm:h-11" :disabled="busy || !changed" @click="submit">
          Сохранить права
        </Button>
      </template>
    </SheetContent>
  </Sheet>
</template>
