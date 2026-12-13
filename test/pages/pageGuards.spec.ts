import { readdirSync, readFileSync } from 'node:fs'

function pageMeta(source: string) {
    const start = source.indexOf('definePageMeta(')
    if (start < 0) return ''
    let depth = 0
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++
        if (source[i] === '}' && --depth === 0)
            return source.slice(start, i + 1)
    }
    return ''
}

function guardOf(file: string) {
    const meta = pageMeta(readFileSync(`app/pages/${file}`, 'utf8'))
    if (/\bauth:\s*false/.test(meta)) return 'guest'
    if (!/middleware:\s*\[?\s*'auth'/.test(meta)) return 'public'
    if (/platformAdmin:\s*true/.test(meta)) return 'platform'
    const permission = meta.match(/requiredPermission:\s*'(\w+)'/)?.[1]
    return permission ? `auth:${permission}` : 'auth'
}

const EXPECTED: Record<string, string> = {
    '[gym]/admin/map.vue': 'auth:manage_settings',
    '[gym]/admin/settings.vue': 'auth:manage_settings',
    '[gym]/admin/users.vue': 'auth:manage_users',
    '[gym]/competitions/[id]/index.vue': 'public',
    '[gym]/competitions/[id]/rules.vue': 'public',
    '[gym]/competitions/[id]/tv.vue': 'public',
    '[gym]/competitions/index.vue': 'public',
    '[gym]/feed.vue': 'public',
    '[gym]/imprint.vue': 'public',
    '[gym]/index.vue': 'public',
    '[gym]/info.vue': 'public',
    '[gym]/leaderboard/index.vue': 'public',
    '[gym]/leaderboard/tv.vue': 'public',
    '[gym]/manage/analytics.vue': 'auth:view_analytics',
    '[gym]/manage/comments.vue': 'auth:manage_comments',
    '[gym]/manage/competitions/[id]/index.vue': 'auth:manage_competitions',
    '[gym]/manage/competitions/[id]/judge.vue': 'auth:judge_competitions',
    '[gym]/manage/competitions/index.vue': 'auth:manage_competitions',
    '[gym]/manage/index.vue': 'auth',
    '[gym]/manage/inventory.vue': 'auth:run_inventory',
    '[gym]/manage/judge.vue': 'auth:judge_competitions',
    '[gym]/manage/map.vue': 'auth:manage_routes',
    '[gym]/manage/moderation.vue': 'auth:manage_comments',
    '[gym]/manage/routes.vue': 'auth:manage_routes',
    '[gym]/manage/tasks.vue': 'auth:manage_tasks',
    '[gym]/map.vue': 'public',
    '[gym]/privacy.vue': 'public',
    '[gym]/route.vue': 'public',
    '[gym]/routes.vue': 'public',
    '[gym]/tv.vue': 'public',
    'account/activity.vue': 'auth',
    'account/export/[token].vue': 'public',
    'account/export/index.vue': 'auth',
    'account/index.vue': 'public',
    'account/settings.vue': 'auth',
    'auth/confirm-email-change/[token].vue': 'guest',
    'auth/confirm-password-reset/[token].vue': 'guest',
    'auth/confirm-verification/[token].vue': 'guest',
    'auth/gym/[token].vue': 'public',
    'auth/invite/[token].vue': 'public',
    'auth/login.vue': 'guest',
    'auth/reauth.vue': 'public',
    'climber.vue': 'auth',
    'friends.vue': 'auth',
    'imprint.vue': 'public',
    'index.vue': 'public',
    'logbook.vue': 'auth',
    'platform/backups.vue': 'platform',
    'platform/gyms/[id].vue': 'platform',
    'platform/gyms/index.vue': 'platform',
    'platform/index.vue': 'platform',
    'platform/insights.vue': 'platform',
    'platform/logs.vue': 'platform',
    'platform/moderation.vue': 'platform',
    'platform/more.vue': 'platform',
    'platform/settings.vue': 'platform',
    'platform/users.vue': 'platform',
    'privacy/account-deletion.vue': 'public',
    'privacy/index.vue': 'public',
    'route.vue': 'public',
    'scan.vue': 'public',
}

const pages = readdirSync('app/pages', { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.vue'))
    .sort()

describe('page guards', () => {
    it('matches the expected guard of every page', () => {
        expect(
            Object.fromEntries(pages.map((file) => [file, guardOf(file)])),
        ).toEqual(EXPECTED)
    })

    it('needs a permission on every gym staff page but the hub', () => {
        const unguarded = pages.filter(
            (file) =>
                /^\[gym\]\/(manage|admin)\//.test(file) &&
                file !== '[gym]/manage/index.vue' &&
                !guardOf(file).startsWith('auth:'),
        )
        expect(unguarded).toEqual([])
    })

    it('limits every platform page to platform admins', () => {
        const open = pages.filter(
            (file) =>
                file.startsWith('platform/') && guardOf(file) !== 'platform',
        )
        expect(open).toEqual([])
    })
})
