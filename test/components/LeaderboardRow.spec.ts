import { mount } from '@vue/test-utils'
import { ref, resolveComponent } from 'vue'
import LeaderboardRow from '~/components/leaderboard/Row.vue'

function mountRow() {
    vi.stubGlobal('resolveComponent', resolveComponent)
    vi.stubGlobal('useI18n', () => ({
        t: (key: string, params?: { n: number }) =>
            key === 'leaderboard.sends' ? `${params?.n} Durchstiege` : key,
        locale: ref('de'),
    }))
    return mount(LeaderboardRow, {
        props: {
            row: {
                rank: 1,
                user: 'u1',
                name: 'Elias S.',
                avatar: '',
                score: 19602,
                sends: 30,
                flashes: 8,
                hardest: '7A+',
            },
        },
        global: { stubs: { ClimberAvatar: true, UIcon: true, NuxtLink: true } },
    })
}

describe('LeaderboardRow', () => {
    it('wraps long stats as whole items instead of running into the score', () => {
        const wrapper = mountRow()
        const sends = wrapper
            .findAll('span')
            .find((span) => span.text() === '30 Durchstiege')!
        expect(sends.classes()).toContain('whitespace-nowrap')
        expect(sends.element.parentElement!.className).toContain('flex-wrap')
        expect(wrapper.get('[data-testid="leaderboard-score"]').text()).toBe(
            '19.602',
        )
    })
})
