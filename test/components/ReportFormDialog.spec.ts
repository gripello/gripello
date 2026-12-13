import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, reactive, ref, watch } from 'vue'
import ReportsFormDialog from '~/components/reports/FormDialog.vue'
import { createReport } from '~/api/moderation'
import { dialogShellStub } from '../__stubs__/dialogShell'

vi.mock('~/api/moderation', () => ({ createReport: vi.fn() }))

const notify = vi.fn()
const locale = ref('en')
const notifyError = vi.fn()

beforeEach(() => {
    vi.mocked(createReport).mockReset().mockResolvedValue({ id: 'rep1' })
    notify.mockReset()
    locale.value = 'en'
    notifyError.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('computed', computed)
    vi.stubGlobal('reactive', reactive)
    vi.stubGlobal('ref', ref)
    vi.stubGlobal('watch', watch)
    vi.stubGlobal('useI18n', () => ({
        t: (key: string) => key,
        locale,
    }))
    vi.stubGlobal('useAuthStore', () => ({ record: null }))
    vi.stubGlobal('useGym', () => ({ gym: ref(null) }))
    vi.stubGlobal('useGymPath', () => (path: string) => path)
    vi.stubGlobal('useCapToken', () => ({
        capHeaders: async () => ({ 'X-Cap-Token': 'report' }),
    }))
    vi.stubGlobal('useNotification', () => ({ notify, error: notifyError }))
})

const field = {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: `<input :value="modelValue"
        @input="$emit('update:modelValue', $event.target.value)" />`,
}

function mountDialog() {
    return mount(ReportsFormDialog, {
        props: { modelValue: true, contentType: 'rating', contentId: 'c1' },
        global: {
            mocks: { $t: (key: string) => key },
            stubs: {
                LayoutDialogShell: dialogShellStub,
                UForm: { template: '<form><slot /></form>' },
                UFormField: { template: '<div><slot /></div>' },
                USelect: {
                    emits: ['update:modelValue'],
                    template: `<button data-testid="report-form-reason"
                        @click="$emit('update:modelValue', 'harassment')" />`,
                },
                UTextarea: field,
                UInput: field,
                UCheckbox: {
                    props: ['modelValue'],
                    emits: ['update:modelValue'],
                    template: `<input type="checkbox" data-testid="report-form-goodfaith"
                        :checked="modelValue"
                        @change="$emit('update:modelValue', $event.target.checked)" />`,
                },
                NuxtLink: { template: '<a><slot /></a>' },
            },
        },
    })
}

async function fillValidReport(wrapper: ReturnType<typeof mountDialog>) {
    await wrapper.find('[data-testid="report-form-reason"]').trigger('click')
    const inputs = wrapper.findAll('input:not([type=checkbox])')
    await inputs[0]!.setValue('this comment is abusive')
    await inputs[1]!.setValue('E2E Reporter')
    await inputs[2]!.setValue('reporter@example.com')
}

const submitButton = (wrapper: ReturnType<typeof mountDialog>) =>
    wrapper.find('[data-testid="report-form-submit"]')

const goodFaith = (wrapper: ReturnType<typeof mountDialog>) =>
    wrapper.find('[data-testid="report-form-goodfaith"]').setValue(true)

describe('ReportsFormDialog', () => {
    it('keeps submit disabled until the good-faith declaration is accepted', async () => {
        const wrapper = mountDialog()
        await fillValidReport(wrapper)
        expect(submitButton(wrapper).attributes('disabled')).toBeDefined()

        await goodFaith(wrapper)
        expect(submitButton(wrapper).attributes('disabled')).toBeUndefined()
    })

    it('keeps submit disabled for a malformed notifier email', async () => {
        const wrapper = mountDialog()
        await fillValidReport(wrapper)
        await goodFaith(wrapper)
        expect(submitButton(wrapper).attributes('disabled')).toBeUndefined()

        await wrapper.findAll('input')[2]!.setValue('not-an-email')
        expect(submitButton(wrapper).attributes('disabled')).toBeDefined()
    })

    it('sends the report in the current language and closes', async () => {
        locale.value = 'fr'
        const wrapper = mountDialog()
        await fillValidReport(wrapper)
        await goodFaith(wrapper)
        await submitButton(wrapper).trigger('click')
        await flushPromises()

        expect(createReport).toHaveBeenCalledWith(
            expect.objectContaining({
                content_type: 'rating',
                content_id: 'c1',
                reason: 'harassment',
                notifier_email: 'reporter@example.com',
                language: 'fr',
                good_faith: true,
            }),
            { 'X-Cap-Token': 'report' },
        )
        expect(notify).toHaveBeenCalledWith('reports.submitted')
        expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
    })

    it('surfaces a failed submit and keeps the dialog open', async () => {
        vi.mocked(createReport).mockRejectedValue(new TypeError('failed'))
        const wrapper = mountDialog()
        await fillValidReport(wrapper)
        await goodFaith(wrapper)
        await submitButton(wrapper).trigger('click')
        await flushPromises()

        expect(notifyError).toHaveBeenCalledWith('notifications.error.generic')
        expect(wrapper.emitted('update:modelValue')).toBeUndefined()
        expect(wrapper.emitted('submitted')).toBeUndefined()
    })
})
