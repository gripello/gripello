import type { Permission } from '#shared/utils/permissions'
import { sanitizeGymMap } from '#shared/utils/mapGeometry'
import { hasOpeningHours } from '#shared/utils/openingHours'
import type { GymRecord, LocationRecord } from '~/types/models'

const NEW_GYM_DAYS = 30

export interface GymSetupState {
    gym: Pick<GymRecord, 'address' | 'opening_hours'>
    locations: Pick<LocationRecord, 'map'>[]
    routeCount: number
    teamSize: number
}

export interface GymSetupStep {
    key: string
    label: string
    to: string
    done: boolean
}

export function isNewGym(created: string, now: Date) {
    return now.getTime() - Date.parse(created) < NEW_GYM_DAYS * 86_400_000
}

export function gymSetupSteps(
    { gym, locations, routeCount, teamSize }: GymSetupState,
    can: (permission: Permission) => boolean,
): GymSetupStep[] {
    const steps: (GymSetupStep & { permission: Permission })[] = [
        {
            key: 'location',
            label: 'mapEditor.addLocation',
            to: '/admin/settings?section=locations',
            permission: 'manage_settings',
            done: locations.length > 0,
        },
        {
            key: 'map',
            label: 'gymSetup.map',
            to: '/admin/map',
            permission: 'manage_settings',
            done: locations.some((location) => !!sanitizeGymMap(location.map)),
        },
        {
            key: 'routes',
            label: 'climbing.create',
            to: '/manage/routes',
            permission: 'manage_routes',
            done: routeCount > 0,
        },
        {
            key: 'team',
            label: 'members.invite',
            to: '/admin/users',
            permission: 'manage_users',
            done: teamSize > 1,
        },
        {
            key: 'info',
            label: 'gymSetup.info',
            to: '/admin/settings?section=info',
            permission: 'manage_settings',
            done: !!gym.address && hasOpeningHours(gym.opening_hours),
        },
    ]
    return steps
        .filter((step) => can(step.permission))
        .map(({ permission: _, ...step }) => step)
}
