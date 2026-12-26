import type { Member, Proposal } from '@/features/team/model'
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import ReviewCard from '@/features/team/ReviewCard.vue'
import TaskAssignee from '@/features/team/TaskAssignee.vue'

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), put: vi.fn() } }))
const owner: Member = { id: 'user:1', ownerId: 1, kind: 'user', name: 'Владелец', executor: true, active: true }
const agent: Member = { id: 'agent:a', ownerId: 1, kind: 'agent', name: 'Джон', executor: true, active: true }

async function mountPicker(members: Member[]) {
  vi.mocked(api.get).mockResolvedValue({ data: { members } })
  const ui = mount(TaskAssignee, { props: { projectId: 'p', taskId: 't', editable: true } })
  await flushPromises()
  return ui
}

describe('команда', () => {
  it('скрывает выбор в личном проекте и исключает наблюдателей и приостановленных агентов', async () => {
    const ui = await mountPicker([owner, { ...agent, executor: false }, { ...agent, id: 'agent:b', active: false }])
    expect(ui.find('select').exists()).toBe(false)
  })
  it('позволяет назначить агента проекта и снять назначение', async () => {
    const ui = await mountPicker([owner, agent])
    vi.mocked(api.put).mockResolvedValueOnce({ data: { assigneeId: agent.id } }).mockResolvedValueOnce({ data: { assigneeId: null } })
    await ui.get('select').setValue(agent.id)
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith('/teams/p/tasks/t/assignee', { assigneeId: agent.id })
    await ui.get('select').setValue('')
    expect(api.put).toHaveBeenLastCalledWith('/teams/p/tasks/t/assignee', { assigneeId: null })
  })
  it('отправляет только выбранные изменения и комментарий', async () => {
    const request: Proposal = {
      id: 'q',
      ownerId: 1,
      revision: 1,
      agentName: agent.name,
      status: 'pending',
      reason: 'Спринт',
      reviewerId: null,
      createdAt: new Date().toISOString(),
      before: {},
      feedback: '',
      accepted: [],
      actions: [{ type: 'create', title: 'Первая' }, { type: 'create', title: 'Вторая' }],
    }
    const ui = mount(ReviewCard, { props: { request, members: [owner, agent], editable: true, busy: false } })
    await ui.get('input').setValue(false)
    await ui.get('textarea').setValue('Первую отложим')
    await ui.findAll('button')[1]!.trigger('click')
    expect(ui.emitted('decide')).toEqual([[[1], 'Первую отложим']])
    await ui.setProps({ editable: false })
    expect(ui.find('button').exists()).toBe(false)
  })
})
