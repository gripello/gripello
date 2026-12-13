import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'

test('confirms an email change and sends the user back to sign in', async ({
    page,
}) => {
    await page.route('**/api/auth/email-change/confirm', (route) =>
        route.fulfill({ status: 204, body: '' }),
    )

    await gotoSettled(page, '/auth/confirm-email-change/looks-like-a-token')
    await page.getByTestId('email-change-password').fill('E2ePassw0rd!')
    await page.getByTestId('email-change-submit').click()

    await expect(page.getByTestId('email-change-done')).toBeVisible()
    await page.getByTestId('email-change-goto-login').click()
    await page.waitForURL(/\/auth\/login/)
})
