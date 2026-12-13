import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useRoles } from '~/composables/useRoles'

describe('useRoles', () => {
    it('shares one cached role list per page under a fixed key', () => {
        const useAsyncData = vi.fn(() => ({}))
        vi.stubGlobal('useAsyncData', useAsyncData)
        useRoles(ref('g1'))
        useRoles(ref('g1'))
        expect(useAsyncData.mock.calls.map(([key]) => key)).toEqual([
            'roles',
            'roles',
        ])
    })
})
