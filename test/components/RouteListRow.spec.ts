import { mount } from '@vue/test-utils'
import RouteListRow from '~/components/route/ListRow.vue'
import type { RouteListItem } from '~/types/models'

vi.stubGlobal('useGymPath', () => (path: string) => `/hall${path}`)

function mountRow(route: object, props: object = {}) {
    return mount(RouteListRow, {
        props: {
            route: {
                id: 'r1',
                name: 'Nordwand',
                ...route,
            } as unknown as RouteListItem,
            ...props,
        },
        global: {
            mocks: { $t: (key: string) => key },
            stubs: {
                LayoutListRow: {
                    props: ['to'],
                    template: '<li><a :href="to"><slot /></a></li>',
                },
                RouteSummary: {
                    props: ['route', 'ticked'],
                    template:
                        '<div :data-ticked="ticked">{{ route.name }}<slot name="markers" /><slot name="meta" /></div>',
                },
                TaskDefectMarker: true,
                RouteRatedMarker: true,
                UBadge: true,
                UIcon: true,
            },
        },
    })
}

describe('RouteListRow', () => {
    it('links the whole row to the route and shows that it is sent', () => {
        const row = mountRow({}, { ticked: true })
        expect(row.get('a').attributes('href')).toBe('/hall/route?id=r1')
        expect(row.get('a').text()).toContain('Nordwand')
        expect(
            row.get('[data-testid="route-view"]').attributes(),
        ).toHaveProperty('data-ticked', 'true')
    })

    it('names the wall, falling back to the location, with anchor and score', () => {
        const meta = (route: object) =>
            mountRow(route).get('[data-testid="route-card-meta"]').text()
        const location = { name: 'Main hall' }
        expect(
            meta({
                anchor_point: 7,
                score: 4.5,
                expand: { location, wall: { name: 'Slab' } },
            }),
        ).toMatch(/^Slab · .*7 · ★ 4\.5$/)
        expect(meta({ expand: { location } })).toBe('Main hall')
    })

    it('warns about a planned removal unless the route is archived', () => {
        const outSoon = (route: object) =>
            mountRow({ removal_planned_for: '2026-12-31', ...route })
                .find('[data-testid="route-card-out-soon"]')
                .exists()
        expect(outSoon({})).toBe(true)
        expect(outSoon({ archived: true })).toBe(false)
    })
})
