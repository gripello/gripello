import { test, expect } from '../../support/fixtures'
import { gotoSettled, gymPath } from '../../support/nav'

test('a guest is redirected from a staff page to the login', async ({
    page,
}) => {
    await gotoSettled(page, '/manage/routes')
    await page.waitForURL(
        (url) =>
            url.pathname === '/auth/login' &&
            url.searchParams.get('redirect') === gymPath('/manage/routes'),
    )
})

test('a routesetter is redirected away from /admin/users', async ({
    setterPage: page,
}) => {
    await gotoSettled(page, '/admin/users')
    await page.waitForURL((url) => !url.pathname.endsWith('/admin/users'))
})

test('a gym admin can reach /admin/users', async ({ adminPage: page }) => {
    await gotoSettled(page, '/admin/users')
    await expect(page).toHaveURL(/\/admin\/users/)
})
