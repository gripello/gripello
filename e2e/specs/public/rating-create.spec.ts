import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'

test('an anonymous visitor can submit a review', async ({ page, route }) => {
    await gotoSettled(page, `/route?id=${route.id}`)

    await page.getByTestId('review-open-cta').click()
    await expect(page.getByTestId('review-form-dialog')).toBeVisible()

    await page
        .getByTestId('review-form-rating')
        .getByRole('radio', { name: /5 out of 5$/ })
        .click()
    await page
        .getByTestId('review-form-comment')
        .first()
        .fill('Great climb, e2e review')
    await page.getByTestId('review-form-submit').click()

    await expect(page.getByTestId('review-form-dialog')).toBeHidden()

    await expect(page.getByTestId('comment-card-report').first()).toBeVisible()
    await expect(page.getByTestId('empty-state')).toBeHidden()
})
