import { readFileSync } from 'node:fs'
import path from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, reactive, ref, type Component } from 'vue'
import TokenAction from '~/components/auth/TokenAction.vue'
import ConfirmEmailChangePage from '~/pages/auth/confirm-email-change/[token].vue'
import ConfirmPasswordResetPage from '~/pages/auth/confirm-password-reset/[token].vue'
import ConfirmVerificationPage from '~/pages/auth/confirm-verification/[token].vue'
import LoginPage from '~/pages/auth/login.vue'
import {
    confirmEmailChange,
    confirmPasswordReset,
    confirmVerification,
    mfaRequired,
    register,
    requestPasswordReset,
    requestVerification,
} from '~/api/auth'

vi.mock('~/api/auth', () => ({
    confirmEmailChange: vi.fn(),
    confirmPasswordReset: vi.fn(),
    confirmVerification: vi.fn(),
    requestPasswordReset: vi.fn(),
    requestVerification: vi.fn(),
    finishOAuth2: vi.fn(),
    listAuthMethods: vi.fn(async () => ({ oauth2: { providers: [] } })),
    login: vi.fn(),
    mfaRequired: vi.fn(),
    startOAuth2: vi.fn(),
    refreshAuth: vi.fn(),
    register: vi.fn(),
    useAuthState: () => ({
        clearAuth: vi.fn(),
        isSignedIn: () => false,
        currentUser: () => null,
    }),
}))

const page = (name: string) =>
    readFileSync(
        path.resolve(import.meta.dirname, `../../app/pages/auth/${name}.vue`),
        'utf8',
    )

describe('auth token pages', () => {
    it.each(['invite/[token]', 'gym/[token]'])(
        '%s calls a link invalid only on 404 and offers a retry otherwise',
        (name) => {
            const source = page(name)
            expect(source).toContain('nullIfNotFound(')
            expect(source).not.toContain('.catch(() => null)')
            expect(source).toMatch(/<LayoutLoadError[^>]*@retry="refresh\(\)"/)
        },
    )

    it('verifies an address only with the password of the sign-up that sent the link', () => {
        const source = page('confirm-verification/[token]')
        expect(source).not.toMatch(/<AuthTokenAction[^>]*\sauto[\s>]/)
        expect(source).toContain('data-testid="verify-password"')
        expect(source).toContain('confirmVerification(token, password.value)')
    })

    it('signs out on the server from the wrong-account step', () => {
        expect(page('invite/[token]')).toMatch(
            /function signOut\(\) \{\n\s+logout\(\)/,
        )
    })
})

const notifyError = vi.fn()
const notify = vi.fn()
const invalidToken = {
    status: 400,
    response: {
        data: {
            token: {
                code: 'validation_invalid_token',
                message: 'Invalid or expired token.',
            },
        },
    },
}

const stubs = {
    LayoutAuthLayout: { template: '<div><slot /></div>' },
    UIcon: true,
    UButton: {
        props: ['disabled', 'loading'],
        emits: ['click'],
        template:
            '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
    },
    UForm: {
        inheritAttrs: false,
        props: ['state'],
        emits: ['submit'],
        expose: ['validate'],
        methods: {
            validate(this: {
                state: unknown
                $attrs: { validate: (state: unknown) => unknown[] }
            }) {
                return this.$attrs.validate(this.state).length === 0
            },
        },
        template:
            '<form :data-testid="$attrs[\'data-testid\']" @submit.prevent="$emit(\'submit\')"><slot /></form>',
    },
    UInput: {
        props: ['modelValue'],
        emits: ['update:modelValue'],
        template:
            '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
    },
    UserPasswordField: {
        props: ['modelValue'],
        emits: ['update:modelValue'],
        template:
            '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
    },
    UserPasswordChangeFields: {
        emits: ['validity'],
        mounted(this: { $emit: (event: string, valid: boolean) => void }) {
            this.$emit('validity', true)
        },
        template: '<div />',
    },
}

function mountPage(page: Component) {
    return mount(page, {
        global: {
            components: { AuthTokenAction: TokenAction },
            mocks: {
                $t: (key: string) => key,
                navigateTo: (to: string) => navigateTo(to),
            },
            stubs,
        },
    })
}

const TOKEN_PAGES = [
    {
        name: 'confirm-email-change',
        page: ConfirmEmailChangePage,
        prefix: 'email-change',
        submit: 'email-change-submit',
        password: 'email-change-password',
        action: confirmEmailChange,
    },
    {
        name: 'confirm-verification',
        page: ConfirmVerificationPage,
        prefix: 'verify',
        submit: 'verify-submit',
        password: 'verify-password',
        action: confirmVerification,
    },
    {
        name: 'confirm-password-reset',
        page: ConfirmPasswordResetPage,
        prefix: 'reset',
        submit: 'confirm-reset-submit',
        password: '',
        action: confirmPasswordReset,
    },
] as const

describe('auth token page states', () => {
    beforeEach(() => {
        notifyError.mockReset()
        vi.stubGlobal('useTemplateRef', () => ref())
        vi.stubGlobal('definePageMeta', () => {})
        vi.stubGlobal('useHead', () => {})
        vi.stubGlobal('navigateTo', vi.fn())
        vi.stubGlobal('useRoute', () => ({
            params: { token: 'tok' },
            query: { redirect: '/nord/route?id=r1' },
        }))
        vi.stubGlobal('usePermissions', () => ({
            memberships: { value: [] },
            ensureLoaded: vi.fn(),
        }))
        vi.stubGlobal(
            'routeParam',
            (params: Record<string, string>, name: string) => params[name],
        )
        vi.stubGlobal('useNotification', () => ({
            notify,
            error: notifyError,
        }))
    })

    it.each(TOKEN_PAGES.filter((entry) => entry.password))(
        '$name blocks submit until the password is filled in',
        async ({ page, submit, password }) => {
            const wrapper = mountPage(page)
            const button = wrapper.get(`[data-testid="${submit}"]`)
            expect(button.attributes('disabled')).toBeDefined()

            await wrapper
                .get(`[data-testid="${password}"]`)
                .setValue('secret-1')
            expect(button.attributes('disabled')).toBeUndefined()
        },
    )

    it.each(TOKEN_PAGES)(
        '$name shows the invalid-link state for a rejected token',
        async ({ page, prefix, submit, password, action }) => {
            vi.mocked(action).mockReset().mockRejectedValue(invalidToken)
            const wrapper = mountPage(page)
            if (password)
                await wrapper
                    .get(`[data-testid="${password}"]`)
                    .setValue('secret-1')
            await flushPromises()
            await wrapper.get(`[data-testid="${submit}"]`).trigger('click')
            await flushPromises()

            expect(action).toHaveBeenCalledWith(
                'tok',
                ...(password ? ['secret-1'] : ['', '']),
            )
            expect(
                wrapper.find(`[data-testid="${prefix}-invalid"]`).exists(),
            ).toBe(true)
            expect(notifyError).not.toHaveBeenCalled()
        },
    )

    async function submitVerification() {
        const wrapper = mountPage(ConfirmVerificationPage)
        await wrapper
            .get('[data-testid="verify-password"]')
            .setValue('secret-1')
        await wrapper.get('[data-testid="verify-submit"]').trigger('click')
        await flushPromises()
        return wrapper
    }

    it('returns to the page the sign-up started from once verified', async () => {
        vi.mocked(confirmVerification).mockReset()
        await submitVerification()
        expect(navigateTo).toHaveBeenCalledWith('/nord/route?id=r1', {
            replace: true,
        })
    })

    it('offers sign-in with the return path when a second factor is needed', async () => {
        vi.mocked(confirmVerification).mockReset().mockRejectedValue({})
        vi.mocked(mfaRequired).mockReturnValueOnce({
            mfaId: 'm1',
            methods: ['totp'],
        })
        const wrapper = await submitVerification()
        expect(navigateTo).not.toHaveBeenCalled()
        await wrapper.get('[data-testid="verify-goto-login"]').trigger('click')
        expect(navigateTo).toHaveBeenCalledWith(
            '/auth/login?redirect=%2Fnord%2Froute%3Fid%3Dr1',
        )
    })

    it('keeps the reset form and shows a generic error for a non-token failure', async () => {
        vi.mocked(confirmPasswordReset)
            .mockReset()
            .mockRejectedValue({
                status: 400,
                response: { data: {} },
                message: 'Password too weak',
            })
        const wrapper = mountPage(ConfirmPasswordResetPage)
        await flushPromises()
        await wrapper
            .get('[data-testid="confirm-reset-submit"]')
            .trigger('click')
        await flushPromises()

        expect(notifyError).toHaveBeenCalledWith('notifications.error.unknown')
        expect(
            wrapper.find('[data-testid="confirm-reset-submit"]').exists(),
        ).toBe(true)
        expect(wrapper.find('[data-testid="reset-invalid"]').exists()).toBe(
            false,
        )
    })
})

async function mountResetRequest() {
    const wrapper = mount(
        defineComponent({
            components: { LoginPage },
            template: '<Suspense><LoginPage /></Suspense>',
        }),
        { global: { mocks: { $t: (key: string) => key }, stubs } },
    )
    await flushPromises()
    await wrapper
        .get('[data-testid="reset-email"]')
        .setValue('climber@example.com')
    return wrapper
}

describe('password reset request', () => {
    beforeEach(() => {
        notify.mockReset()
        notifyError.mockReset()
        vi.mocked(requestPasswordReset).mockReset()
        vi.stubGlobal('useTemplateRef', () => ref())
        vi.stubGlobal('nextTick', nextTick)
        vi.stubGlobal('definePageMeta', () => {})
        vi.stubGlobal('useHead', () => {})
        vi.stubGlobal('navigateTo', vi.fn())
        vi.stubGlobal('setAuthPersistent', vi.fn())
        vi.stubGlobal('onNuxtReady', () => {})
        vi.stubGlobal('useRoute', () => ({
            query: { view: 'requestReset' },
            hash: '',
        }))
        vi.stubGlobal('useRouter', () => ({
            resolve: () => ({ fullPath: '/auth/login' }),
            push: vi.fn(),
            replace: vi.fn(),
            back: vi.fn(),
        }))
        vi.stubGlobal('useCapToken', () => ({ capHeaders: async () => ({}) }))
        vi.stubGlobal('usePermissions', () => ({
            memberships: { value: [] },
            ensureLoaded: vi.fn(),
        }))
        vi.stubGlobal('useOrgSettings', () => ({
            allowRegistration: { value: true },
        }))
        vi.stubGlobal('usePasskeyLogin', () => ({
            autofill: vi.fn(),
            stopAutofill: vi.fn(),
        }))
        vi.stubGlobal('useNotification', () => ({
            notify,
            error: notifyError,
        }))
    })

    it('blocks a request with an invalid e-mail', async () => {
        const wrapper = await mountResetRequest()
        await wrapper
            .get('[data-testid="reset-email"]')
            .setValue('not-an-email')
        await wrapper.get('[data-testid="reset-form"]').trigger('submit')
        await flushPromises()

        expect(requestPasswordReset).not.toHaveBeenCalled()
        expect(notify).not.toHaveBeenCalled()
        expect(notifyError).not.toHaveBeenCalled()
        expect(wrapper.find('[data-testid="reset-form"]').exists()).toBe(true)
    })

    it('keeps the form and shows an error when the request fails outright', async () => {
        vi.mocked(requestPasswordReset).mockRejectedValue({ status: 0 })
        const wrapper = await mountResetRequest()
        await wrapper.get('[data-testid="reset-form"]').trigger('submit')
        await flushPromises()

        expect(requestPasswordReset).toHaveBeenCalledWith(
            'climber@example.com',
            {},
        )
        expect(notifyError).toHaveBeenCalledWith('notifications.error.unknown')
        expect(notify).not.toHaveBeenCalled()
        expect(wrapper.find('[data-testid="reset-form"]').exists()).toBe(true)
    })
})

describe('check your email', () => {
    const replace = vi.fn()
    const push = vi.fn()

    async function mountView(view: string) {
        const route = reactive({
            query: { view, redirect: '/nord/route?id=r1' } as Record<
                string,
                string
            >,
            hash: '',
        })
        replace.mockReset().mockImplementation(({ query }) => {
            route.query = query
        })
        push.mockReset()
        vi.stubGlobal('useRoute', () => route)
        vi.stubGlobal('useRouter', () => ({
            resolve: () => ({ fullPath: '/auth/login' }),
            push,
            replace,
            back: vi.fn(),
        }))
        vi.stubGlobal('useI18n', () => ({
            t: (key: string) => key,
            locale: ref('en'),
        }))
        vi.mocked(register).mockReset()
        vi.mocked(requestVerification).mockReset()
        const wrapper = mount(
            defineComponent({
                components: { LoginPage },
                template: '<Suspense><LoginPage /></Suspense>',
            }),
            {
                global: {
                    mocks: { $t: (key: string) => key },
                    stubs: {
                        ...stubs,
                        LayoutAuthLayout: {
                            props: ['subtitle'],
                            template:
                                '<div><h2>{{ subtitle }}</h2><slot /></div>',
                        },
                    },
                },
            },
        )
        await flushPromises()
        return wrapper
    }

    it('stays on screen after sign-up and resends to the same address', async () => {
        const wrapper = await mountView('register')
        await wrapper.get('[data-testid="register-username"]').setValue('nora')
        await wrapper
            .get('[data-testid="register-email"]')
            .setValue('nora@example.com')
        await wrapper.get('[data-testid="register-form"]').trigger('submit')
        await flushPromises()

        expect(register).toHaveBeenCalledWith(
            expect.objectContaining({ redirect: '/nord/route?id=r1' }),
            {},
        )
        expect(wrapper.find('[data-testid="check-email"]').exists()).toBe(true)
        expect(wrapper.get('h2').text()).toBe('nora@example.com')

        await wrapper.get('[data-testid="check-email-resend"]').trigger('click')
        await flushPromises()
        expect(requestVerification).toHaveBeenCalledWith(
            'nora@example.com',
            {},
            '/nord/route?id=r1',
        )
    })

    it('asks for the address again after a reload', async () => {
        const wrapper = await mountView('checkEmail')
        await wrapper.get('[data-testid="check-email-resend"]').trigger('click')
        expect(requestVerification).not.toHaveBeenCalled()
        expect(push).toHaveBeenCalledWith({
            query: {
                view: 'resendVerification',
                redirect: '/nord/route?id=r1',
            },
        })
    })
})
