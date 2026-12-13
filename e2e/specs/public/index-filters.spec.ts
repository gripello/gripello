import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'
import { uiaa } from '../../support/seed'

test('filters the route list by search text', async ({ page }) => {
    await gotoSettled(page, '/routes')
    await page.getByTestId('filter-search').fill('e2e-route-1')
    await expect(page.getByTestId('index-table')).toContainText('e2e-route-1')
})

test('filters by grade, and every visible row actually matches', async ({
    page,
    createRoute,
}) => {
    const five = await createRoute(uiaa('5'))
    const six = await createRoute(uiaa('6'))
    await gotoSettled(page, '/routes')
    await page.getByTestId('index-filter-difficulty').click()
    await page.getByRole('option', { name: '5 · UIAA', exact: true }).click()

    const table = page.getByTestId('index-table')
    await page
        .getByTestId('filter-search')
        .fill(five.name.replace(/-\d+$/, '-'))
    await expect(table.getByTestId(`index-row-${five.id}`)).toBeVisible()
    await expect(table.getByTestId(`index-row-${six.id}`)).toHaveCount(0)

    await page
        .getByTestId('index-filter-difficulty')
        .locator('[data-slot="trailingClear"]')
        .click()
    await expect(table.getByTestId(`index-row-${six.id}`)).toBeVisible()
})
