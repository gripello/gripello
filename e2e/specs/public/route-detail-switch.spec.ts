import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'

test('switching to another route via the command palette shows that route', async ({
    page,
    createRoute,
}) => {
    const first = await createRoute()
    const second = await createRoute()
    await gotoSettled(page, `/route?id=${first.id}`)
    await expect(page.getByTestId('route-page-name')).toHaveText(first.name)

    await page.getByTestId('command-palette-open').click()
    const input = page.getByTestId('command-palette-input')
    await input.fill(second.name)
    await expect(
        page.getByTestId('command-palette').getByRole('option').first(),
    ).toContainText(second.name)
    await input.press('Enter')

    await page.waitForURL(new RegExp(`id=${second.id}`))
    await expect(page.getByTestId('route-page-name')).toHaveText(second.name)
})
