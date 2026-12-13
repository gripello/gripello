import { test, expect } from '../../support/fixtures'
import { gymPath } from '../../support/nav'

const noindex = (html: string) =>
    /<meta[^>]+name="robots"[^>]+content="noindex"/.test(html)

test('indexes public gym pages and keeps app-only pages out', async ({
    page,
}) => {
    for (const path of [gymPath('/'), gymPath('/routes'), '/'])
        expect(noindex((await (await page.goto(path))?.text()) ?? '')).toBe(
            false,
        )
    for (const path of ['/auth/login', '/scan', gymPath('/tv')])
        expect(noindex((await (await page.goto(path))?.text()) ?? '')).toBe(
            true,
        )
})
