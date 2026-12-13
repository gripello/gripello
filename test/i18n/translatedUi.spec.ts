import { readFileSync } from 'node:fs'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { useTemplateRef } from 'vue'
import de from '../../i18n/locales/de.json'
import en from '../../i18n/locales/en.json'
import es from '../../i18n/locales/es.json'
import fr from '../../i18n/locales/fr.json'
import nl from '../../i18n/locales/nl.json'
import AuthLayout from '~/components/layout/AuthLayout.vue'
import FootBar from '~/components/layout/FootBar.vue'
import MapView from '~/components/map/MapView.vue'
import MapFloorLayer from '~/components/map/FloorLayer.vue'
import MapCanvas from '~/components/map/MapCanvas.vue'
import MapRouteMarker from '~/components/map/RouteMarker.vue'
import RouteCard from '~/components/route/Card.vue'
import { useSvgPanZoom } from '~/composables/useSvgPanZoom'
import { useCoarsePointer } from '~/composables/useCoarsePointer'
import { AUTH_ERROR_KEYS, authErrorKind } from '~/utils/authErrors'
import { GYM_VIEWS } from '~/utils/moderation'
import type { RouteListItem } from '~/types/models'

vi.stubGlobal('defineI18nConfig', (config: unknown) => config)
vi.stubGlobal('useRouter', () => ({}))
vi.stubGlobal('useNuxtData', () => ({ data: ref(null) }))
vi.stubGlobal('useTemplateRef', useTemplateRef)
vi.stubGlobal('useSvgPanZoom', useSvgPanZoom)
vi.stubGlobal('useCoarsePointer', useCoarsePointer)
vi.stubGlobal('useVersionCheck', () => ({
    appVersionLabel: '2.1.1',
    installedNotes: ref(''),
    installedBase: ref('2.1.1'),
    installedPublishedAt: ref(''),
    installedCommits: ref([]),
    repoUrl: ref(''),
    error: ref(null),
    loading: ref(false),
}))
vi.stubGlobal('useAppStatus', () => ({
    isHealthy: ref(true),
    onlineCount: ref(3),
}))

const { default: i18nConfig } = await import('../../i18n/i18n.config')

const source = (file: string) => readFileSync(file, 'utf8')

describe.each(Object.entries({ en, de, nl, fr, es }))(
    'translated UI in %s',
    (locale, messages) => {
        const missing: string[] = []
        const i18n = createI18n({
            ...(i18nConfig as () => object)(),
            legacy: false,
            locale,
            messages: { [locale]: messages },
            missing: (_, key) => {
                missing.push(key)
            },
        })
        const t = i18n.global.t
        const global = { plugins: [i18n] }

        beforeEach(() => {
            missing.length = 0
            vi.stubGlobal('useI18n', () => i18n.global)
        })
        afterEach(() => expect(missing).toEqual([]))

        it('auth pages show the brand eyebrow and their hint', () => {
            const wrapper = mount(AuthLayout, {
                props: { subtitle: t('account.newPasswordHint') },
                global: { ...global, stubs: { LayoutBrandLogo: true } },
            })
            expect(
                wrapper.get('[data-testid="auth-brand-eyebrow"]').text(),
            ).toBe(t('account.eyebrowBrand'))
            expect(wrapper.get('[data-testid="auth-subtitle"]').text()).toBe(
                t('account.newPasswordHint'),
            )
            expect(source('app/pages/auth/login.vue')).toContain(
                "requestReset: t('account.reset_hint')",
            )
            expect(
                source('app/pages/auth/confirm-password-reset/[token].vue'),
            ).toContain("subtitle: $t('account.newPasswordHint')")
            expect(t('account.reset_hint')).not.toBe('account.reset_hint')
        })

        it('footer names the server status', () => {
            const wrapper = mount(FootBar, {
                props: { gymSlug: 'gym', settings: {}, collapsed: false },
                global: {
                    ...global,
                    stubs: {
                        ULink: true,
                        UChip: true,
                        UButton: true,
                        LayoutLegalLinks: true,
                        NotificationsReleaseNotesDialog: true,
                        NotificationsUpdatePill: true,
                        UDropdownMenu: {
                            template:
                                '<div><slot /><slot name="status" /></div>',
                        },
                    },
                },
            })
            expect(wrapper.get('[data-testid="footer-health"]').text()).toBe(
                t('notifications.success.health'),
            )
        })

        it('maps captcha and wrong-password failures to translated messages', () => {
            const captcha = t(
                AUTH_ERROR_KEYS[
                    authErrorKind({
                        status: 400,
                        data: { message: 'Captcha verification failed.' },
                    })
                ],
            )
            expect(captcha).toBe(t('notifications.error.captcha'))
            expect(captcha).not.toContain('Captcha verification failed')
            expect(
                source('app/pages/auth/confirm-email-change/[token].vue'),
            ).toMatch(
                /fieldErrorCode\(error, 'password'\)\)\s+return t\('account.wrongOldPassword'\)/,
            )
            expect(t('account.wrongOldPassword')).not.toBe(
                'account.wrongOldPassword',
            )
        })

        it('route table headers use the climbing terms', () => {
            const page = source('app/pages/[gym]/routes.vue')
            for (const key of [
                'climbing.difficulty',
                'climbing.anchor_point',
                'climbing.creators',
                'routes.screwed_at',
            ]) {
                expect(t(key)).not.toBe(key)
            }
            for (const key of [
                'climbing.anchor_point',
                'climbing.creators',
                'routes.screwed_at',
            ])
                expect(page).toContain(`sortableHeader(t('${key}')`)
            expect(page).toContain('sortableHeader(gradeColumnTitle.value')
            expect(source('app/composables/useGradeSystems.ts')).toContain(
                "`${t('climbing.difficulty')} (",
            )
        })

        it('moderation inbox names its title and views', () => {
            expect(source('app/pages/[gym]/manage/moderation.vue')).toContain(
                ':title="t(\'moderation.title\')"',
            )
            expect(source('app/composables/useModerationInbox.ts')).toContain(
                'label: t(`moderation.views.${value}`)',
            )
            for (const key of [
                'moderation.title',
                ...GYM_VIEWS.map((view) => `moderation.views.${view}`),
            ])
                expect(t(key)).not.toMatch(/^moderation\./)
        })

        it('checked route count uses the plural form', () => {
            const forms = (messages.mapPlacement.checked as string).split(' | ')
            const one = t('mapPlacement.checked', { n: 1 }, 1)
            const two = t('mapPlacement.checked', { n: 2 }, 2)
            expect(one).toBe(forms[0]!.replace('{n}', '1'))
            expect(two).toBe(forms[forms.length - 1]!.replace('{n}', '2'))
            expect(one + two).not.toContain('|')
            expect(source('app/pages/[gym]/manage/map.vue')).toMatch(
                /'mapPlacement\.checked',\s+\{ n: placement\.checkedIds\.value\.size \},\s+placement\.checkedIds\.value\.size/,
            )
        })

        it('route card shows the route type', () => {
            const wrapper = mount(RouteCard, {
                props: {
                    route: {
                        id: 'r1',
                        name: 'Nordwand',
                        type: 'Boulder',
                    } as unknown as RouteListItem,
                },
                global: {
                    ...global,
                    stubs: {
                        RouteColorDot: true,
                        GradeLabel: true,
                        TaskDefectMarker: true,
                        RouteRatedMarker: true,
                        UIcon: true,
                    },
                },
            })
            expect(wrapper.get('[data-testid="route-card-type"]').text()).toBe(
                t('routes.types.boulder'),
            )
        })

        it('map dots name the route colour', () => {
            const wrapper = mount(MapView, {
                props: {
                    map: { width: 40, height: 30, shapes: [] },
                    walls: [
                        {
                            id: 'north',
                            location: 'hall',
                            name: 'North',
                            sort: 1,
                            outline: [
                                [2, 2],
                                [38, 2],
                                [38, 5],
                            ],
                            edge: [
                                [2, 5],
                                [38, 5],
                            ],
                        },
                    ],
                    routes: [
                        {
                            id: 'r1',
                            name: 'One',
                            color: '#e53935',
                            wall: 'north',
                            wall_position: 0.5,
                        },
                    ],
                },
                global: {
                    ...global,
                    components: { MapFloorLayer, MapCanvas, MapRouteMarker },
                    stubs: { UButton: true },
                },
            })
            expect(
                wrapper
                    .get('[data-testid="map-route-dot"]')
                    .attributes('aria-label'),
            ).toBe(`One, ${t('colors.red')}`)
        })
    },
)
