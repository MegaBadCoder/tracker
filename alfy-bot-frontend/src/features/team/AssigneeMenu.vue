<script setup lang="ts">
import type { Member } from './model'
import { Bot, ChevronDown, UserRound, UserRoundMinus } from 'lucide-vue-next'
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

const props = defineProps<{ members: Member[], selected: string | null, disabled: boolean, label: string }>()
defineEmits<{ change: [id: string] }>()
const eligible = computed(() => props.members.filter(m => m.active && m.executor))
const current = computed(() => props.members.find(m => m.id === props.selected))
</script>

<template>
  <DropdownMenu v-if="eligible.length > 1 || selected">
    <DropdownMenuTrigger as-child>
      <Button type="button" variant="outline" :disabled="disabled" :aria-label="label" class="h-11 w-full min-w-0 shrink justify-start sm:h-9">
        <component :is="current?.kind === 'agent' ? Bot : UserRound" class="text-muted-foreground" />
        <span class="truncate">{{ current?.name ?? 'Без исполнителя' }}{{ current && !current.active ? ' · пауза' : '' }}</span>
        <ChevronDown class="ml-auto text-muted-foreground" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-64 max-w-[90vw]">
      <DropdownMenuRadioGroup :model-value="selected ?? ''" @update:model-value="typeof $event === 'string' && $emit('change', $event)">
        <DropdownMenuRadioItem value="" class="min-h-11 cursor-pointer sm:min-h-9">
          <UserRoundMinus />Без исполнителя
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem v-for="m in eligible" :key="m.id" :value="m.id" :disabled="eligible.length < 2" class="min-h-11 cursor-pointer sm:min-h-9">
          <component :is="m.kind === 'agent' ? Bot : UserRound" />
          <span class="break-words min-w-0">{{ m.name }}{{ m.kind === 'agent' ? ' · агент' : '' }}</span>
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
