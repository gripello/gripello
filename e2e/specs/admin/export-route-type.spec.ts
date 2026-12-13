import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'

test('the export dialog sends type labels in the ui language', async ({
    adminPage: page,
}) => {
    await gotoSettled(page, '/manage/routes')
    await page.getByTestId('routes-select-all').click()
    await page.getByTestId('routes-export').click()
    await page.getByTestId('routes-export-xlsx').click()

    const exportRequest = page.waitForRequest('**/api/ui/xlsx')
    await page.getByTestId('export-confirm').click()
    const body = (await exportRequest).postDataJSON()
    expect(body.typeLabels).toEqual({ Route: 'Route', Boulder: 'Boulder' })
})
