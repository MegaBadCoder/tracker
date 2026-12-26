import { ref } from 'vue'
import { api } from '@/api/client'

export const approvalCount = ref(0)
let generation = 0

export async function refreshApprovals() {
  const current = ++generation
  try {
    const { data } = await api.get<{ count: number }>('/teams/pending/count')
    if (current === generation)
      approvalCount.value = data.count
  }
  catch {
    if (current === generation)
      approvalCount.value = 0
  }
}
