import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'
import { createComment } from '../../support/comments'
import { waitForAuditRow } from '../../support/audit'
import { getPlatformUser } from '../../support/api'

test('admins narrow the audit log down to one member', async ({
    adminPage: page,
    setterPage,
    api,
    testPrefix,
    route,
}) => {
    await gotoSettled(setterPage, '/manage/routes', /\/manage\/routes/)
    await gotoSettled(page, '/account/activity')
    const commentId = await createComment(
        setterPage,
        route.id,
        `${testPrefix}-by-setter`,
    )
    const [row] = await waitForAuditRow(page, {
        q: commentId,
        action: 'create',
    })
    const setter = await getPlatformUser(api, row!.actor!)

    await gotoSettled(page, '/account/activity')
    await page.getByTestId('audit-filter-actor').click()
    await page
        .getByRole('option', {
            name:
                [setter.firstname, setter.name].filter(Boolean).join(' ') ||
                setter.username,
            exact: true,
        })
        .click()

    await expect
        .poll(
            async () =>
                new Set(
                    await page
                        .getByTestId('audit-card-actor')
                        .allTextContents(),
                ),
        )
        .toEqual(new Set([row!.actor_label]))
    await expect(page.getByTestId(`audit-card-${row!.id}`)).toBeVisible()
})
