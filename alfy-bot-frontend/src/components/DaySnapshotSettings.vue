<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useUserStore } from '@/stores/user-store'

const store = useUserStore()
const savedTime = computed(() => store.user?.daySnapshotTime ?? null)
const enabled = ref(false)
const time = ref('08:00')
const saving = ref(false)
const error = ref(false)
const value = computed(() => enabled.value ? time.value : null)
const changed = computed(() => savedTime.value !== value.value)

watch(savedTime, (saved) => {
  enabled.value = saved !== null
  time.value = saved ?? '08:00'
}, { immediate: true })

watch(value, () => {
  error.value = false
})

async function save() {
  if (saving.value || !changed.value || value.value === '')
    return

  saving.value = true
  error.value = false
  try {
    await store.updateDaySnapshotTime(value.value)
  }
  catch {
    error.value = true
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <form class="space-y-2" aria-label="План дня" @submit.prevent="save">
    <div class="flex items-center justify-between gap-2">
      <label for="day-snapshot-enabled" class="text-sm font-medium text-foreground">
        Сохранять план дня
      </label>
      <Switch id="day-snapshot-enabled" v-model:checked="enabled" :disabled="saving" />
    </div>
    <p class="text-xs text-muted-foreground">
      Alfy сохранит план в выбранное время, а итог дня — в полночь. Приложение можно закрыть.
    </p>
    <template v-if="enabled">
      <label for="day-snapshot-time" class="text-sm font-medium text-foreground">
        Время фиксации плана
      </label>
      <Input id="day-snapshot-time" v-model="time" type="time" required :disabled="saving" />
      <p class="text-xs text-muted-foreground">
        Часовой пояс — {{ store.timezone }}. Уже сохранённый план останется без изменений.
      </p>
    </template>
    <p v-if="error" role="alert" class="text-sm text-destructive">
      Не удалось сохранить настройку. Попробуйте ещё раз.
    </p>
    <Button v-if="changed || saving" type="submit" :disabled="saving || value === ''">
      {{ saving ? 'Сохраняем…' : enabled ? 'Сохранить время' : 'Отключить фиксацию' }}
    </Button>
  </form>
</template>
