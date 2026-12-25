import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'
import { getGym, updateGym } from '../../support/api'

test.beforeEach(async ({ page }) => {
    await page.route('https://tile.openstreetmap.org/**', (route) =>
        route.abort(),
    )
})

test('staff save opening hours and the info page shows them', async ({
    ownGym,
}) => {
    const page = await ownGym.page()
    await gotoSettled(page, `/${ownGym.slug}/admin/settings?section=info`)
    const description = `E2E gym ${Date.now()}`
    await page.getByTestId('settings-info-description').fill(description)
    await page.getByTestId('opening-hours-mon-add').click()
    await page.getByTestId('opening-hours-mon-0-opens').fill('07:00')
    await page.getByTestId('opening-hours-mon-0-closes').fill('23:00')
    await page.getByTestId('opening-hours-copy-monday').click()
    await expect(page.getByTestId('opening-hours-fri-0-opens')).toHaveValue(
        '07:00',
    )
    await page.getByTestId('settings-save').click()
    await expect(page.getByTestId('settings-save')).toBeHidden()

    const gym = await getGym(ownGym.api, ownGym.slug)
    expect(gym.description).toBe(description)
    expect(gym.opening_hours?.mon).toEqual([['07:00', '23:00']])
    expect(gym.opening_hours?.fri).toEqual([['07:00', '23:00']])

    await gotoSettled(page, `/${ownGym.slug}/info`)
    await expect(page.getByTestId('gym-info-description')).toHaveText(
        description,
    )
    await expect(page.getByTestId('gym-info-hours')).toContainText(
        '07:00–23:00',
    )
    await expect(page.getByTestId('gym-info-status')).toBeVisible()
})

for (const width of [360, 1280]) {
    test(`the gym info fields stay apart at ${width}px`, async ({ ownGym }) => {
        await updateGym(ownGym.api, ownGym.slug, {
            address: 'Hanauer Landstraße 186, 60314 Frankfurt am Main',
            opening_hours: { mon: [['10:00', '23:00']] },
        })
        const page = await ownGym.page()
        await page.setViewportSize({ width, height: 800 })
        await gotoSettled(page, `/${ownGym.slug}/admin/settings?section=info`)

        const box = async (testId: string) =>
            (await page.getByTestId(testId).boundingBox())!
        const editor = await box('opening-hours-editor')
        const remove = await box('opening-hours-mon-0-remove')
        const note = await box('settings-info-hours-note')
        expect(remove.x + remove.width).toBeLessThanOrEqual(
            editor.x + editor.width + 1,
        )
        expect(note.y).toBeGreaterThanOrEqual(editor.y + editor.height)

        const address = await box('settings-info-address')
        const locate = await box('settings-info-locate')
        expect(address.x + address.width).toBeLessThanOrEqual(locate.x)
    })
}

test('the info page and the landing map show the gym location after consent', async ({
    page,
    ownGym,
    testPrefix,
}) => {
    await updateGym(ownGym.api, ownGym.slug, {
        latitude: 52.52,
        longitude: 13.405,
        address: 'Hauptstr. 1\n10115 Berlin',
        amenities: ['showers', 'toilets'],
    })

    await gotoSettled(page, `/${ownGym.slug}/info`)
    await expect(page.getByTestId('gym-amenity-showers')).toBeVisible()
    await expect(page.getByTestId('gym-amenity-toilets')).toBeVisible()
    await expect(page.getByTestId('gym-directions')).toHaveAttribute(
        'href',
        /destination=52\.52,13\.405/,
    )
    const map = page.getByTestId('gym-location-map')
    await expect(map.locator('.gym-map-pin')).toHaveCount(0)
    const worker = page.waitForResponse((response) =>
        response.url().includes('maplibre-gl-worker'),
    )
    const workerErrors: string[] = []
    page.on('console', (message) => {
        if (/worker failed to load|MIME type/i.test(message.text()))
            workerErrors.push(message.text())
    })
    await map.getByTestId('gym-map-consent').click()
    await expect(map.locator('.gym-map-pin')).toHaveCount(1)
    expect((await worker).headers()['content-type']).toMatch(/javascript/)
    expect(workerErrors).toEqual([])

    await gotoSettled(page, '/')
    const landingMap = page.getByTestId('gym-location-map')
    await landingMap
        .locator(`.gym-map-marker[title="${testPrefix} Gym"] .gym-map-pin`)
        .click()
    const card = landingMap.getByTestId('gym-map-card')
    await expect(card).toContainText('Hauptstr. 1')
    await card.getByTestId('gym-map-card-open').click()
    await page.waitForURL((url) => url.pathname === `/${ownGym.slug}`)
})
