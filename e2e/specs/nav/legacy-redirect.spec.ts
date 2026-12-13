import { test, expect } from '../../support/fixtures'
import { gotoSettled, gymPath } from '../../support/nav'

test('a bookmarked manage page still opens for staff', async ({
    setterPage: page,
}) => {
    await gotoSettled(page, '/manage/routes', /\/manage\/routes/)
    expect(new URL(page.url()).pathname).toBe(gymPath('/manage/routes'))
    await expect(page.getByTestId('nav-link-manage-routes')).toBeVisible()
})

test('gym pages remember the gym in a cookie', async ({ page }) => {
    await gotoSettled(page, gymPath('/map'))
    const cookie = (await page.context().cookies()).find(
        (entry) => entry.name === 'gym',
    )
    expect(cookie?.value).toBe(gymPath('/').slice(1))
    expect(cookie?.sameSite).toBe('Lax')
})
