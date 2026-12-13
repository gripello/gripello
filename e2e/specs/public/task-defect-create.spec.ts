import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'
import { PNG_PIXEL } from '../../support/tasks'
import { listTasks } from '../../support/api'

test('a visitor reports a defect with a photo and sees the known-issue banner', async ({
    page,
    adminApi,
    route,
    testPrefix,
}) => {
    await gotoSettled(page, `/route?id=${route.id}`)
    await expect(page.getByTestId('task-defect-banner')).toBeHidden()

    await page.getByTestId('route-more-actions').click()

    await page.getByTestId('task-defect-open').click()
    const dialog = page.getByTestId('task-defect-dialog')
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('task-defect-submit')).toBeDisabled()

    await page.getByTestId('task-defect-category-loose_bolt').click()
    await page
        .getByTestId('task-defect-description')
        .fill(`${testPrefix} bolt at the third clip turns`)
    await dialog.locator('input[type="file"]').setInputFiles({
        name: 'bolt.png',
        mimeType: 'image/png',
        buffer: PNG_PIXEL,
    })
    await page.getByTestId('task-defect-submit').click()

    await expect(dialog).toBeHidden()
    await expect(page.getByTestId('task-defect-banner')).toBeVisible()

    const [task] = await listTasks(adminApi, { route: route.id })
    expect(task).toMatchObject({
        kind: 'defect',
        category: 'loose_bolt',
        priority: 4,
        status: 'open',
        reporter: '',
    })
    expect(task!.photo).toBeTruthy()
})
