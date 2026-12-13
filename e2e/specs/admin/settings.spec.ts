import { test, expect } from '../../support/fixtures'
import { gotoSettled } from '../../support/nav'
import { getGym, updateGym, updateSettings } from '../../support/api'

test('updates organization settings', async ({ ownGym }) => {
    const page = await ownGym.page()
    await gotoSettled(
        page,
        `/${ownGym.slug}/admin/settings?section=organization`,
    )

    const value = `E2E Org ${Date.now()}`
    await page.getByTestId('settings-org-name').fill(value)
    await page.getByTestId('settings-save').click()
    await expect(page.getByTestId('settings-save')).toBeHidden()

    await gotoSettled(
        page,
        `/${ownGym.slug}/admin/settings?section=organization`,
    )
    await expect(page.getByTestId('settings-org-name')).toHaveValue(value)
})

test('shows an error and keeps the form open when save fails', async ({
    ownGym,
}) => {
    const page = await ownGym.page()
    const settings = `/${ownGym.slug}/admin/settings?section=organization`
    await gotoSettled(page, settings)

    const orgName = page.getByTestId('settings-org-name')
    const original = `E2E Baseline ${Date.now()}`
    await orgName.fill(original)
    await page.getByTestId('settings-save').click()
    await expect(page.getByTestId('settings-save')).toBeHidden()

    await page.route(/\/api\/gyms\/[^/?]+(\?|$)/, (route) =>
        route.abort('failed'),
    )

    await page.getByTestId('settings-org-name').fill(`E2E Fail ${Date.now()}`)
    await page.getByTestId('settings-save').click()

    await expect(
        page.locator(
            '[data-testid="global-snackbar-message"][data-color="error"]',
        ),
    ).toBeVisible()
    await expect(page.getByTestId('settings-save')).toBeVisible()

    await page.unroute(/\/api\/gyms\/[^/?]+(\?|$)/)
    await gotoSettled(page, settings)
    await expect(page.getByTestId('settings-org-name')).toHaveValue(original)
})

test('legal fields are saved on the gym', async ({ ownGym }) => {
    const page = await ownGym.page()
    await gotoSettled(page, `/${ownGym.slug}/admin/settings?section=legal`)
    const address = `E2E Street ${Date.now()}\n12345 City`
    await page.getByTestId('settings-legal-address').first().fill(address)
    await page.getByTestId('settings-legal-add-representative').click()
    const representative = page
        .getByTestId('settings-legal-representative')
        .last()
    await representative
        .getByTestId('settings-legal-representative-name')
        .fill('E2E Representative')
    await representative
        .getByTestId('settings-legal-representative-role')
        .fill('Chair')
    await page.getByTestId('settings-legal-vat-id').fill('DE123456789')
    await page.getByTestId('settings-save').click()
    await expect(page.getByTestId('settings-save')).toBeHidden()

    const gym = await getGym(ownGym.api, ownGym.slug)
    expect(gym.legal_address).toBe(address)
    expect(gym.legal_vat_id).toBe('DE123456789')
    expect(gym.legal_representatives).toContainEqual({
        name: 'E2E Representative',
        role: 'Chair',
    })
})

test(
    'operator legal fields feed the built-in imprint page',
    {
        tag: '@global',
    },
    async ({ page, api }) => {
        const address = `E2E Operator ${Date.now()}\n12345 City`
        await updateSettings(api, {
            imprint_url: '',
            privacy_url: '',
            legal_name: 'E2E Operator GmbH',
            legal_address: address,
            legal_vat_id: 'DE987654321',
            legal_representatives: [{ name: 'E2E Operator', role: 'CEO' }],
        })

        const response = await page.goto('/imprint')
        const html = (await response?.text()) ?? ''
        expect(html).toContain('E2E Operator')
        expect(html).toContain('DE987654321')
        await expect(page.getByTestId('imprint-address')).toContainText(
            address.split('\n')[0]!,
        )
        await expect(page.getByTestId('imprint-incomplete')).toHaveCount(0)

        await expect(page.getByTestId('footer-imprint')).toHaveAttribute(
            'href',
            '/imprint',
        )
        await expect(page.getByTestId('footer-privacy')).toHaveAttribute(
            'href',
            '/privacy',
        )
    },
)

test(
    'external operator legal URLs override the built-in pages',
    {
        tag: '@global',
    },
    async ({ page, api }) => {
        const imprintUrl = 'https://example.com/imprint'
        await updateSettings(api, {
            imprint_url: imprintUrl,
            privacy_url: '',
        })
        try {
            await gotoSettled(page, '/')
            await expect(page.getByTestId('footer-imprint')).toHaveAttribute(
                'href',
                imprintUrl,
            )
            await expect(page.getByTestId('footer-privacy')).toHaveAttribute(
                'href',
                '/privacy',
            )
        } finally {
            await updateSettings(api, { imprint_url: '' })
        }
    },
)

test('removing a representative marks the form dirty and saves', async ({
    ownGym,
}) => {
    const page = await ownGym.page()
    const legal = `/${ownGym.slug}/admin/settings?section=legal`
    await updateGym(ownGym.api, ownGym.slug, {
        legal_representatives: [
            { name: 'E2E Keep', role: 'Chair' },
            { name: 'E2E Drop', role: 'Treasurer' },
        ],
    })
    await gotoSettled(page, legal)

    const rows = page.getByTestId('settings-legal-representative')
    await expect(rows).toHaveCount(2)

    await page
        .getByTestId('settings-legal-remove-representative')
        .last()
        .click()
    await expect(rows).toHaveCount(1)
    await expect(page.getByTestId('settings-save')).toBeVisible()
    await page.getByTestId('settings-save').click()
    await expect(page.getByTestId('settings-save')).toBeHidden()

    await gotoSettled(page, legal)
    await expect(rows).toHaveCount(1)
    await expect(
        rows.getByTestId('settings-legal-representative-name'),
    ).toHaveValue('E2E Keep')
})

test('an unsaved edit survives a live change from another admin and saving keeps both', async ({
    ownGym,
    api,
}) => {
    const page = await ownGym.page()
    const description = `E2E description ${Date.now()}`
    const otherName = `E2E Live ${Date.now()}`
    await gotoSettled(page, `/${ownGym.slug}/admin/settings?section=info`)
    await page.getByTestId('settings-info-description').fill(description)

    await updateGym(api, ownGym.slug, { name: otherName })
    await page.getByTestId('settings-section-organization').click()
    await expect(page.getByTestId('settings-org-name')).toHaveValue(otherName)
    await page.getByTestId('settings-section-info').click()
    await expect(page.getByTestId('settings-info-description')).toHaveValue(
        description,
    )

    await page.getByTestId('settings-save').click()
    await expect(page.getByTestId('settings-save')).toBeHidden()
    const gym = await getGym(ownGym.api, ownGym.slug)
    expect(gym.name).toBe(otherName)
    expect(gym.description).toBe(description)
})
