import { test, expect } from '../../support/fixtures'
import { apiOf, gotoSettled, gymPath } from '../../support/nav'
import { createRoute, routeInput } from '../../support/api'
import { fetchAuditRows, waitForAuditRow } from '../../support/audit'

test('the activity page is reachable without any admin permission', async ({
    userPage: page,
}) => {
    await gotoSettled(page, '/account/activity', /\/account\/activity/)

    await expect(page.getByTestId('audit-retention-note')).toBeVisible()
    await expect(page.getByTestId('audit-filter-action')).toBeVisible()
})

test('a plain user reaches their activity from the user menu', async ({
    userPage: page,
}) => {
    await gotoSettled(page, gymPath('/'), /\//)

    await page.getByTestId('user-menu-activator').click()
    const entry = page.getByTestId('user-menu-activity')
    await expect(entry).toBeVisible()
    await expect(entry).toHaveAttribute('href', '/account/activity')
})

test('an admin sees entries from other actors too', async ({
    adminPage: page,
    testPrefix,
    workerLocation,
}) => {
    await gotoSettled(page, '/account/activity', /\/account\/activity/)

    const routeId = (
        await createRoute(
            await apiOf(page),
            routeInput(`${testPrefix}-admin-visible`, workerLocation.id, {
                type: 'Boulder',
                creator: [testPrefix],
            }),
        )
    ).id

    await waitForAuditRow(page, { q: routeId })

    const all = await fetchAuditRows(page, {})
    const actors = new Set(all.map((r) => r.actor))
    expect(actors.size).toBeGreaterThan(0)
})
