import { readFileSync } from 'node:fs'
import { SUPPORTED_LOCALES } from '~/utils/locales'

const source = readFileSync('app/pages/account/settings.vue', 'utf8')

describe('account settings page', () => {
    it('uses the settings layout with drill-down on phones and tabs on desktop', () => {
        expect(source).toMatch(/<SettingsLayout[\s\S]*query-key="tab"/)
        expect(source).toMatch(
            /<SettingsLayout[\s\S]*drill-down\s+desktop-tabs/,
        )
        expect(source).toMatch(/test-id-prefix="profile"/)
        expect(source).toMatch(/:unsaved-changes="hasChanges"/)
    })

    it('explains a profile frozen by moderation instead of a generic error', () => {
        expect(source).toMatch(
            /fieldErrorCode\(err, 'profile'\) === 'moderation_hidden'\) \{\s+notifyError\(t\('account.profileHidden'\)\)/,
        )
    })

    it('explains a lockout and the last-admin refusal instead of a generic error', () => {
        expect(source.match(/throttledErrorKey\(err\)\)/g)).toHaveLength(2)
        expect(source).toMatch(
            /fieldErrorCode\(err, 'gym'\) === 'validation_last_admin'\) \{\s+notifyError\(t\('account.lastAdmin'\)\)/,
        )
    })

    it('lets the climber remove avatar and banner and saves the removals with the profile in one request', () => {
        expect(source).toMatch(
            /<UserProfileImages[\s\S]*removable-avatar[\s\S]*@remove-avatar="removeAvatar"/,
        )
        expect(source).toMatch(
            /else if \(avatarRemoved\.value\) formData\.append\('avatar', ''\)/,
        )
        expect(source).toMatch(
            /else if \(bannerRemoved\.value\) formData\.append\('banner', ''\)/,
        )
        expect(source).not.toMatch(/deleteAvatar|deleteBanner/)
    })

    it('refuses to save a malformed e-mail address', () => {
        expect(source).toMatch(/email: \[required\(t\), validEmail\(t\)\]/)
        expect(source).toMatch(
            /section === 'profile' &&\s+\(await profileForm\.value\?\.validate\(\{ silent: true \}\)\) === false\s+\)\s+return/,
        )
    })

    it('lists languages by code instead of emoji flags', () => {
        expect(source).toMatch(
            /<span class="locale-code mr-3">\{\{\s+loc\.code\.toUpperCase\(\)\s+\}\}<\/span>/,
        )
        for (const { name } of SUPPORTED_LOCALES)
            expect(name).not.toMatch(/[\u{1F1E6}-\u{1F1FF}]/u)
    })
})
