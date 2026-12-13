import type { Page } from '@playwright/test'
import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'

const locationRow = (page: Page, name: string) =>
    page.locator(`[data-testid="settings-location"][data-name="${name}"]`)

test('admins add, rename and delete locations used by the route form', async ({
    adminPage: page,
    testPrefix,
}) => {
    const name = `${testPrefix} Hall`
    const renamed = `${testPrefix} Wall`

    await gotoSettled(page, '/admin/settings?section=locations')
    await page.getByTestId('settings-location-new').fill(name)
    await page.getByTestId('settings-location-add').click()
    await expect(locationRow(page, name)).toHaveCount(1)
    await expect(page.getByTestId('settings-location-new')).toHaveValue('')

    const renameSaved = page.waitForResponse(
        (response) =>
            response.request().method() === 'PATCH' &&
            /\/api\/locations\/[^/]+$/.test(response.url()),
    )
    await locationRow(page, name)
        .getByTestId('settings-location-name')
        .fill(renamed)
    await page.keyboard.press('Enter')
    expect((await renameSaved).ok()).toBe(true)
    await expect(locationRow(page, renamed)).toHaveCount(1)

    await gotoSettled(page, '/manage/routes')
    await page.getByTestId('routes-create-open').click()
    await page.getByTestId('route-form-location').click()
    await expect(
        page.getByRole('option', { name: renamed, exact: true }),
    ).toBeVisible()

    await gotoSettled(page, '/admin/settings?section=locations')
    await locationRow(page, renamed)
        .getByTestId('settings-location-delete')
        .click()
    await expect(locationRow(page, renamed)).toHaveCount(0)
})
