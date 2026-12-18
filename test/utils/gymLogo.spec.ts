import { readFileSync } from 'node:fs'
import path from 'node:path'
import { LIGHT_LOGO_MARKER, logoChipClass } from '~/utils/gymLogo'

describe('logoChipClass', () => {
    it('puts only logos marked as light on the dark chip', () => {
        expect(logoChipClass('logo_abc-light.png')).toBe(
            'logo-chip logo-chip--dark',
        )
        expect(logoChipClass('logo_abc-light')).toBe(
            'logo-chip logo-chip--dark',
        )
        for (const logo of [
            'logo_abc.png',
            'light_abc.png',
            'my_light_logo_abc.png',
            '',
            null,
            undefined,
        ])
            expect(logoChipClass(logo), String(logo)).toBe('logo-chip')
    })

    it('uses the marker Go appends on upload', () => {
        const go = readFileSync(
            path.resolve(
                import.meta.dirname,
                '../../backend/internal/platform/blob/blob.go',
            ),
            'utf8',
        )
        expect(go).toContain(`const LightMarker = "${LIGHT_LOGO_MARKER}"`)
    })
})
