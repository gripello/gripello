import { describe, expect, it } from 'vitest'
import { gymSetupSteps, isNewGym, type GymSetupState } from '~/utils/gymSetup'

const empty: GymSetupState = {
    gym: { address: '', opening_hours: null },
    locations: [],
    routeCount: 0,
    teamSize: 1,
}
const all = () => true
const doneKeys = (state: Partial<GymSetupState>) =>
    gymSetupSteps({ ...empty, ...state }, all)
        .filter((step) => step.done)
        .map((step) => step.key)

describe('gymSetupSteps', () => {
    it('starts with every step open, in the order they build on each other', () => {
        const steps = gymSetupSteps(empty, all)
        expect(steps.map((step) => step.key)).toEqual([
            'location',
            'map',
            'routes',
            'team',
            'info',
        ])
        expect(steps.some((step) => step.done)).toBe(false)
    })

    it('ticks off what the gym already has', () => {
        expect(doneKeys({ locations: [{ map: null }] })).toEqual(['location'])
        expect(doneKeys({ routeCount: 3, teamSize: 2 })).toEqual([
            'routes',
            'team',
        ])
        const hours = { mon: [['07:00', '23:00']] } as never
        expect(
            doneKeys({ gym: { address: 'Main St 1', opening_hours: hours } }),
        ).toEqual(['info'])
        expect(
            doneKeys({ gym: { address: 'Main St 1', opening_hours: null } }),
        ).toEqual([])
    })

    it('offers only steps the viewer may do', () => {
        expect(
            gymSetupSteps(
                empty,
                (permission) => permission === 'manage_routes',
            ).map((step) => step.key),
        ).toEqual(['routes'])
        expect(gymSetupSteps(empty, () => false)).toEqual([])
    })
})

describe('isNewGym', () => {
    const now = new Date('2026-12-25T12:00:00Z')

    it('covers the first 30 days', () => {
        expect(isNewGym('2026-11-26T12:00:00Z', now)).toBe(true)
        expect(isNewGym('2026-11-25T11:00:00Z', now)).toBe(false)
    })
})
