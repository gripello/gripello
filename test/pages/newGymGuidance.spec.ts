import { readFileSync } from 'node:fs'
import path from 'node:path'

const page = (file: string) =>
    readFileSync(
        path.resolve(import.meta.dirname, `../../app/pages/[gym]/${file}`),
        'utf8',
    )

describe('new gym guidance', () => {
    it('shows the setup list to staff who may change the gym', () => {
        expect(page('index.vue')).toMatch(
            /can\('manage_settings'\) &&\s+!!gym\.value &&\s+\(!routes\.value\.length \|\| isNewGym/,
        )
    })

    it('replaces the route tools with create and import while there are no routes', () => {
        const routes = page('manage/routes.vue')
        expect(routes).toMatch(/<FilterBar\s+v-if="!gymHasNoRoutes"/)
        expect(routes).toContain(
            '<div v-if="!gymHasNoRoutes" class="route-manager__actions">',
        )
        expect(routes).toContain('data-testid="routes-empty-create"')
        expect(routes).toContain('data-testid="routes-empty-import"')
    })
})
