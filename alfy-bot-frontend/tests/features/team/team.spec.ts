import type { Member, Proposal, Seat } from '@/features/team/model'
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import AgentPermissions from '@/features/team/AgentPermissions.vue'
import ReviewCard from '@/features/team/ReviewCard.vue'
import TaskAssignee from '@/features/team/TaskAssignee.vue'

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), put: vi.fn() } }))
const owner: Member = { id: 'user:1', ownerId: 1, kind: 'user', name: 'Владелец', executor: true, active: true }
const agent: Member = { id: 'agent:a', ownerId: 1, kind: 'agent', name: 'Джон', executor: true, active: true }

async function mountPicker(members: Member[]) {
  vi.mocked(api.get).mockResolvedValue({ data: { members } })
  const ui = mount(TaskAssignee, { attachTo: document.body, props: { projectId: 'p', taskId: 't', editable: true } })
  await flushPromises()
  return ui
}

describe('команда', () => {
  it('скрывает выбор в личном проекте и исключает наблюдателей и приостановленных агентов', async () => {
    const ui = await mountPicker([owner, { ...agent, executor: false }, { ...agent, id: 'agent:b', active: false }])
    expect(ui.find('[aria-label="Исполнитель"]').exists()).toBe(false)
    ui.unmount()
  })
  it('позволяет назначить агента проекта и снять назначение', async () => {
    const ui = await mountPicker([owner, agent, { ...agent, id: 'agent:b', active: false }, { ...agent, id: 'agent:c', executor: false }])
    vi.mocked(api.put).mockResolvedValueOnce({ data: { assigneeId: agent.id } }).mockResolvedValueOnce({ data: { assigneeId: null } })
    expect(ui.get('button').text()).toContain('Без исполнителя')
    await ui.get('button').trigger('click')
    await flushPromises()
    const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))
    expect(options().map(el => el.textContent?.trim())).toEqual(['Без исполнителя', 'Владелец', 'Джон · агент'])
    options()[2]!.click()
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith('/teams/p/tasks/t/assignee', { assigneeId: agent.id })
    expect(ui.get('button').text()).toContain('Джон')
    await ui.get('button').trigger('click')
    await flushPromises()
    options()[0]!.click()
    await flushPromises()
    expect(api.put).toHaveBeenLastCalledWith('/teams/p/tasks/t/assignee', { assigneeId: null })
    ui.unmount()
  })
  it('меняет права только после явного сохранения в панели', async () => {
    const seat: Seat = {
      agentId: 'a',
      ownerId: 1,
      paused: false,
      executor: true,
      notifyFree: true,
      permissions: { claim: 'review', create: 'review', edit: 'review', assign: 'deny', complete: 'review' },
    }
    const save = vi.fn().mockResolvedValue(undefined)
    const ui = mount(AgentPermissions, { attachTo: document.body, props: { name: 'Джон', seat, editable: true, busy: false, save } })
    await ui.get('button').trigger('click')
    await flushPromises()
    const panel = document.querySelector<HTMLElement>('[role="dialog"]')!
    const submit = Array.from(panel.querySelectorAll('button')).find(b => b.textContent?.includes('Сохранить права'))!
    expect(submit.disabled).toBe(true)
    panel.querySelectorAll<HTMLElement>('[role="switch"]')[1]!.click()
    await flushPromises()
    expect(panel.textContent).toContain('назначения будут сняты')
    expect(seat.executor).toBe(true)
    expect(save).not.toHaveBeenCalled()
    submit.click()
    await flushPromises()
    expect(save).toHaveBeenCalledWith({ ...seat, executor: false })
    ui.unmount()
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
    await ui.get('[role="checkbox"]').trigger('click')
    await ui.get('textarea').setValue('Первую отложим')
    await ui.findAll('button').find(b => b.text().includes('Принять выбранные'))!.trigger('click')
    expect(ui.emitted('decide')).toEqual([[[1], 'Первую отложим']])
    await ui.setProps({ editable: false })
    expect(ui.find('button').exists()).toBe(false)
  })
})
