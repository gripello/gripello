import { readFileSync } from 'node:fs'

describe('platform users page', () => {
    it('shows the table loading instead of its empty text during a reload', () => {
        const source = readFileSync('app/pages/platform/users.vue', 'utf8')
        expect(source).toMatch(
            /<UTable[^<]*?:loading="loading"[^<]*?data-testid="platform-user-table"/,
        )
    })
})
