import { readFileSync } from 'node:fs'
import path from 'node:path'

const source = readFileSync(
    path.resolve(import.meta.dirname, '../../app/pages/[gym]/route.vue'),
    'utf8',
)

describe('gym route page', () => {
    it('shows "removed" only for a 404 and keeps the shown route when a refresh fails', () => {
        expect(source).toMatch(
            /useOfflineData\(\s+routeKey,\s+keepShownOnError\(routeKey,/,
        )
        expect(source).toContain('await nullIfNotFound(')
    })

    it('turns the review CTA into editing once the climber has reviewed the route', () => {
        expect(source).toMatch(
            /const myReview = computed\(\s+\(\) => routeRatings\.data\.value\.find\(\(rating\) => rating\.mine\) \?\? null,/,
        )
        expect(source).toMatch(/<ReviewFormDialog[\s\S]+?:review="myReview"/)
        expect(source).toMatch(
            /data-testid="review-open-cta"[\s\S]+?myReview\s+\? 'ratings\.editOwn'\s+: 'ratings\.createReview'/,
        )
    })

    it('offers no new review on an archived route but keeps editing your own', () => {
        expect(source).toMatch(
            /v-if="!metadata\.archived \|\| myReview"\s+color="neutral"[\s\S]+?data-testid="review-open-cta"/,
        )
    })

    it('lets guests log an ascent through sign-in and reopens the dialog on return', () => {
        expect(source).toMatch(
            /<UButton\s+color="primary"[\s\S]+?data-testid="tick-open"\s+@click="logAscent"/,
        )
        expect(source).toContain(
            'redirect: gymPath(`/route?id=${route_id.value}&log=1`)',
        )
        expect(source).toMatch(
            /if \(nuxtRoute\.query\.log\)[\s\S]+?tickDialog\.value = isLoggedIn/,
        )
    })

    it('offers a review after logging only where one can still be written', () => {
        expect(source).toMatch(
            /metadata\.value\?\.archived \|\| myReview\.value\s+\? undefined/,
        )
        expect(source).toContain(':saved-action="reviewAction"')
    })

    it('offers a retry when reviews or defects fail to load instead of hiding them', () => {
        expect(source).toMatch(
            /keepShownOnError\(ratingsKey,[\s\S]+?\{ default: \(\) => \[\] \}/,
        )
        expect(source).toMatch(
            /keepShownOnError\(defectsKey,[\s\S]+?\{ default: \(\) => \[\] \}/,
        )
        expect(source).not.toMatch(/\.catch\(\(err\) =>/)
        expect(source).toMatch(
            /<LayoutLoadError\s+v-if="ratingsError"\s+@retry="routeRatings\.refresh\(\)"/,
        )
        expect(source).toMatch(
            /<LayoutLoadError\s+v-if="defectsError"[\s\S]+?@retry="getOpenDefects\(\)"/,
        )
    })
})
