import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'
import { findReport, listRouteRatings } from '../../support/api'
import { createComment } from '../../support/comments'
import { createReport } from '../../support/reports'
import { decide, openCase } from '../../support/moderation'

test('a report shows up in the inbox with its notice details', async ({
    adminPage: page,
    route,
    testPrefix,
}) => {
    await gotoSettled(page, '/manage/moderation')
    const commentId = await createComment(
        page,
        route.id,
        `${testPrefix}-reported`,
    )
    await createReport({
        contentId: commentId,
        explanation: `${testPrefix}-explanation`,
    })

    const detail = await openCase(page, `${testPrefix}-reported`)
    await expect(detail).toContainText(`${testPrefix}-explanation`)
    await expect(detail).toContainText('Spam or fraud')
})

test('hiding a reported comment closes the report', async ({
    adminPage: page,
    adminApi,
    route,
    testPrefix,
}) => {
    await gotoSettled(page, '/manage/moderation')
    const commentId = await createComment(
        page,
        route.id,
        `${testPrefix}-remove-me`,
    )
    const reportId = await createReport({
        contentId: commentId,
        explanation: `${testPrefix}-remove`,
    })

    await openCase(page, `${testPrefix}-remove-me`)
    await decide(page, 'hide', 'Breaches the rules.')

    await expect.poll(() => findReport(reportId).status).toBe('actioned')
    const ratings = await listRouteRatings(adminApi, route.id)
    expect(ratings.map((rating) => rating.id)).not.toContain(commentId)
})

test('keeping a reported comment rejects the report and leaves it in place', async ({
    adminPage: page,
    adminApi,
    route,
    testPrefix,
}) => {
    await gotoSettled(page, '/manage/moderation')
    const commentId = await createComment(
        page,
        route.id,
        `${testPrefix}-keep-me`,
    )
    const reportId = await createReport({
        contentId: commentId,
        explanation: `${testPrefix}-keep`,
    })

    await openCase(page, `${testPrefix}-keep-me`)
    await decide(page, 'approve')

    await expect.poll(() => findReport(reportId).status).toBe('rejected')
    const ratings = await listRouteRatings(adminApi, route.id)
    expect(ratings.map((rating) => rating.id)).toContain(commentId)
})
