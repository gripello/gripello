export const LIGHT_LOGO_MARKER = '-light'

const lightLogo = new RegExp(`${LIGHT_LOGO_MARKER}(\\.[a-z0-9]+)?$`)

export const logoChipClass = (logo: string | null | undefined) =>
    lightLogo.test(logo ?? '') ? 'logo-chip logo-chip--dark' : 'logo-chip'
