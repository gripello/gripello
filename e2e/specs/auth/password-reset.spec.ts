import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'

test('submits a password reset request', async ({ page }) => {
    await gotoSettled(page, '/auth/login')
    await page.getByTestId('login-goto-reset').click()
    await page.getByTestId('reset-email').fill('e2e-user@gripello.test')
    await page.getByTestId('reset-submit').click()
    await expect(page.getByTestId('global-snackbar').last()).toBeVisible({
        timeout: 15_000,
    })
})
