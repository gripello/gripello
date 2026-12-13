import type { Page } from '@playwright/test'
import { test, expect } from '../../support/fixtures'
import { apiOf, gotoSettled } from '../../support/nav'
import { Api, listOwnTicks } from '../../support/api'

async function signOutFromOtherDevice(page: Page) {
    const { token } = await (
        await apiOf(page)
    ).post<{ token: string }>('/me/sessions/sign-out-others')
    return new Api(token)
}

async function expectSignInPrompt(page: Page, routeId: string) {
    const notice = page.getByTestId('session-ended')
    await expect(notice).toBeVisible()
    await expect(
        page.locator(
            '[data-testid="global-snackbar-message"][data-color="error"]',
        ),
    ).toHaveCount(0)
    await notice.getByTestId('global-snackbar-action').click()
    await expect(page).toHaveURL(/\/auth\/login\?redirect=/)
    const redirect = new URL(page.url()).searchParams.get('redirect')
    expect(redirect).toContain(`id=${routeId}`)
}

test('a tick logged while the session ended elsewhere keeps its note and asks to sign in again', async ({
    pageAs,
    createUser,
    route,
}) => {
    const climber = await createUser('user', 'expiry-tick')
    const deviceA = await pageAs(climber)
    const deviceB = await pageAs(climber)

    await gotoSettled(deviceA, `/route?id=${route.id}`)
    await deviceA.getByTestId('tick-open').click()
    const note = deviceA.getByTestId('tick-note').first()
    await note.fill('Heel hook beta')

    await gotoSettled(deviceB, '/account')
    const keptSession = await signOutFromOtherDevice(deviceB)

    await deviceA.getByTestId('tick-submit').click()
    await expect(deviceA.getByTestId('tick-dialog')).toBeVisible()
    await expect(note).toHaveValue('Heel hook beta')
    expect(await listOwnTicks(keptSession, { route: route.id })).toEqual([])
    await expectSignInPrompt(deviceA, route.id)
})
