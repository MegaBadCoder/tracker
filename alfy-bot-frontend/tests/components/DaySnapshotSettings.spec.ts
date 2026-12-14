import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import DaySnapshotSettings from '@/components/DaySnapshotSettings.vue'
import { useUserStore } from '@/stores/user-store'

vi.mock('@/api/client', () => ({
  api: { patch: vi.fn(), get: vi.fn() },
}))

describe('время фиксации плана дня', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    localStorage.clear()
    setActivePinia(createPinia())
    useUserStore().setUser({ firstName: 'А', timezone: 'Asia/Yekaterinburg' })
  })

  it('включает фиксацию, сохраняет полночь и отключает через null', async () => {
    const wrapper = mount(DaySnapshotSettings)
    expect(wrapper.find('input[type=time]').exists()).toBe(false)
    await wrapper.get('[role=switch]').trigger('click')
    expect(wrapper.text()).toContain('Asia/Yekaterinburg')
    await wrapper.get('input[type=time]').setValue('00:00')
    vi.mocked(api.patch).mockResolvedValueOnce({ data: { daySnapshotTime: '00:00' } })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.patch).toHaveBeenCalledWith('/auth/day-snapshot-time', { daySnapshotTime: '00:00' })
    expect(useUserStore().user?.daySnapshotTime).toBe('00:00')
    expect(wrapper.find('button[type=submit]').exists()).toBe(false)

    await wrapper.get('[role=switch]').trigger('click')
    vi.mocked(api.patch).mockResolvedValueOnce({ data: { daySnapshotTime: null } })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.patch).toHaveBeenLastCalledWith('/auth/day-snapshot-time', { daySnapshotTime: null })
    expect(useUserStore().user?.daySnapshotTime).toBeNull()
  })

  it('подхватывает профиль после загрузки и сохраняет ввод при ошибке сети', async () => {
    const wrapper = mount(DaySnapshotSettings)
    vi.mocked(api.get).mockResolvedValueOnce({ data: { firstName: 'А', daySnapshotTime: '07:35' } })
    await useUserStore().fetchMe()
    await flushPromises()
    const input = wrapper.get<HTMLInputElement>('input[type=time]')
    expect(input.element.value).toBe('07:35')
    await input.setValue('09:10')
    vi.mocked(api.patch).mockRejectedValueOnce(new Error('Нет сети'))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role=alert]').text()).toContain('Не удалось')
    expect(useUserStore().user?.daySnapshotTime).toBe('07:35')
    expect(input.element.value).toBe('09:10')
  })
})
