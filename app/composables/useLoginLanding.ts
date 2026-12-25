import { staffLandingPath } from '~/utils/nav'

export function useLoginLanding(redirect: string | null) {
    const { memberships, ensureLoaded } = usePermissions()
    return async () => {
        if (redirect) return redirect
        await ensureLoaded()
        return staffLandingPath(memberships.value)
    }
}
