import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'

test('offers sign-in after verifying an account with a second factor', async ({
    page,
}) => {
    await page.route('**/api/auth/verification/confirm', (route) =>
        route.fulfill({
            status: 401,
            json: { mfaId: 'pending', methods: ['totp'] },
        }),
    )

    await gotoSettled(page, '/auth/confirm-verification/looks-like-a-token')
    await page.getByTestId('verify-password').fill('any-password-1')
    await page.getByTestId('verify-submit').click()
    await expect(page.getByTestId('verify-done')).toBeVisible()

    await page.getByTestId('verify-goto-login').click()
    await page.waitForURL(/\/auth\/login/)
})
