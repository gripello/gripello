import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'

test('adding an existing member shows a readable message', async ({
    adminPage: page,
}) => {
    await gotoSettled(page, '/admin/users')
    await page.getByTestId('member-invite-open').click()
    await page
        .getByTestId('member-invite-email')
        .fill('e2e-routesetter@gripello.test')
    await page.getByTestId('member-invite-submit').click()

    await expect(page.getByTestId('global-snackbar').last()).toContainText(
        'This person is already a member.',
    )
})

test('settings image labels and the logo alt text come from i18n', async ({
    adminPage: page,
}) => {
    await gotoSettled(page, '/admin/settings')
    await expect(page.getByTestId('settings-asset-label-logo')).toHaveText(
        'App logo',
    )
    await expect(page.getByTestId('settings-asset-label-icon')).toHaveText(
        'Browser icon',
    )
    await expect(page.getByTestId('settings-asset-label-sign')).toHaveText(
        'Logo on route labels',
    )

    const switcher = page.locator('[data-testid="gym-switcher"]:visible')
    await expect(switcher).toHaveAttribute('aria-label', /\S/)
    await expect(switcher).not.toHaveAttribute('aria-label', /^Logo/)
    await expect(
        page.getByTestId('nav-logo').locator('img').first(),
    ).toHaveAttribute('alt', '')
})
