import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import {
    isRealtimeConnected,
    onConnect,
    subscribeRealtime,
    useLiveRefresh,
    useRealtime,
} from '~/composables/useRealtime'
import { useAuthState } from '~/api/auth'
import { jsonResponse, mockApi } from '../api/apiMock'

class FakeEventSource extends EventTarget {
    static readonly CLOSED = 2
    static instances: FakeEventSource[] = []
    readyState = 1

    constructor(
        readonly url: string,
        readonly init?: EventSourceInit,
    ) {
        super()
        FakeEventSource.instances.push(this)
    }

    close() {
        this.readyState = FakeEventSource.CLOSED
    }

    emit(type: string, data: unknown) {
        this.dispatchEvent(
            new MessageEvent(type, { data: JSON.stringify(data) }),
        )
    }
}

const token = `x.${btoa(JSON.stringify({ exp: 4102444800 }))}.y`

let api: ReturnType<typeof mockApi>
let stops: (() => void)[]

const stream = () => FakeEventSource.instances.at(-1)!
const subscriptionCalls = () =>
    api.fetchMock.mock.calls
        .map((_, index) => api.request(index))
        .filter((call) => call.method === 'PUT')

function track(stop: () => void) {
    stops.push(stop)
    return stop
}

async function connect(clientId = 'c1') {
    stream().emit('connect', { clientId })
    await vi.waitFor(() =>
        expect(
            subscriptionCalls().some((call) => call.url.includes(clientId)),
        ).toBe(true),
    )
}

async function connectWithFakeTimers(clientId: string) {
    stream().emit('connect', { clientId })
    await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
    FakeEventSource.instances = []
    vi.stubGlobal('EventSource', FakeEventSource)
    api = mockApi()
    stops = []
})

afterEach(async () => {
    vi.useRealTimers()
    for (const stop of stops) stop()
    await new Promise((resolve) => setTimeout(resolve, 0))
})

describe('subscribeRealtime', () => {
    it('opens one stream and subscribes the topic set once connected', async () => {
        useAuthState().saveAuth({ token, record: { id: 'u1' } as never })
        const ticks = vi.fn()
        const gym = vi.fn()
        track(subscribeRealtime('own_ticks', ticks))
        track(subscribeRealtime('gym_changes:g1', gym))
        expect(FakeEventSource.instances).toHaveLength(1)
        expect(stream().url).toBe('/api/realtime')
        expect(stream().init).toEqual({ withCredentials: true })

        await connect()
        const [put] = subscriptionCalls()
        expect(put).toMatchObject({
            url: '/api/realtime/c1/subscriptions',
            body: { topics: ['gym_changes:g1', 'own_ticks'] },
        })
        expect(put!.headers.get('Authorization')).toBe(`Bearer ${token}`)

        stream().emit('own_ticks', { kind: 'tick.created', action: 'create' })
        expect(ticks).toHaveBeenCalledWith({
            kind: 'tick.created',
            action: 'create',
        })
        expect(gym).not.toHaveBeenCalled()
    })

    it('reports the connection after the subscription and on every reconnect', async () => {
        const connected = vi.fn()
        track(onConnect(connected))
        track(subscribeRealtime('own_ticks', vi.fn()))
        expect(isRealtimeConnected()).toBe(false)
        await connect('c1')
        await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
        expect(isRealtimeConnected()).toBe(true)

        await connect('c2')
        await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(2))
        expect(subscriptionCalls().at(-1)!.url).toContain('/realtime/c2/')
    })

    it('tells connect callbacks whether the stream dropped or was reopened for a new token', async () => {
        const connected = vi.fn()
        track(onConnect(connected))
        track(subscribeRealtime('own_ticks', vi.fn()))
        await connect('c1')
        await vi.waitFor(() =>
            expect(connected).toHaveBeenLastCalledWith(false),
        )

        useAuthState().saveAuth({ token, record: { id: 'u1' } as never })
        await connect('c2')
        await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(2))
        expect(connected).toHaveBeenLastCalledWith(false)

        stream().dispatchEvent(new Event('error'))
        await connect('c3')
        await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(3))
        expect(connected).toHaveBeenLastCalledWith(true)
        useAuthState().clearAuth()
    })

    it('reconnects when the app or tab returns from a long absence', async () => {
        const setVisibility = (state: DocumentVisibilityState) => {
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                value: state,
            })
            document.dispatchEvent(new Event('visibilitychange'))
        }
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
        try {
            const connected = vi.fn()
            track(onConnect(connected))
            track(subscribeRealtime('own_ticks', vi.fn()))
            await connect('c1')
            await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
            const first = stream()

            setVisibility('hidden')
            now.mockReturnValue(1_010_000)
            setVisibility('visible')
            expect(stream()).toBe(first)

            setVisibility('hidden')
            now.mockReturnValue(1_050_000)
            setVisibility('visible')
            expect(first.readyState).toBe(FakeEventSource.CLOSED)
            expect(stream()).not.toBe(first)
            await connect('c2')
            await vi.waitFor(() =>
                expect(connected).toHaveBeenLastCalledWith(true),
            )
        } finally {
            now.mockRestore()
            delete (document as { visibilityState?: unknown }).visibilityState
        }
    })

    it('updates the topics when they change and closes when none are left', async () => {
        const stop = subscribeRealtime('own_ticks', vi.fn())
        await connect()
        const stopGym = subscribeRealtime('gym:g1', vi.fn())
        await vi.waitFor(() => expect(subscriptionCalls()).toHaveLength(2))
        expect(subscriptionCalls()[1]!.body).toEqual({
            topics: ['gym:g1', 'own_ticks'],
        })

        const handler = vi.fn()
        track(subscribeRealtime('gym:g1', handler))
        stopGym()
        stream().emit('gym:g1', { kind: 'gym.updated' })
        expect(handler).toHaveBeenCalledTimes(1)

        stops.pop()!()
        stop()
        await vi.waitFor(() =>
            expect(stream().readyState).toBe(FakeEventSource.CLOSED),
        )
    })

    it('resubscribes with the new token and replays what it missed, not on profile saves', async () => {
        const auth = useAuthState()
        auth.saveAuth({ token, record: { id: 'u1' } as never })
        track(subscribeRealtime('own_ticks', vi.fn()))
        await connect()
        stream().dispatchEvent(
            new MessageEvent('own_ticks', { data: '{}', lastEventId: '41' }),
        )
        auth.saveUser({ id: 'u1', name: 'Ann' } as never)
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(subscriptionCalls()).toHaveLength(1)

        auth.clearAuth()
        await vi.waitFor(() => expect(subscriptionCalls()).toHaveLength(2))
        expect(FakeEventSource.instances).toHaveLength(1)
        const put = subscriptionCalls().at(-1)!
        expect(put.headers.has('Authorization')).toBe(false)
        expect(put.body).toEqual({ topics: ['own_ticks'], since: 41 })
    })

    it('retries a failed subscription with backoff', async () => {
        vi.useFakeTimers()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const connected = vi.fn()
        track(onConnect(connected))
        track(subscribeRealtime('own_ticks', vi.fn()))
        api.respond({ status: 503, data: {} }, 503)
        await connectWithFakeTimers('c1')
        expect(connected).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(500)
        expect(subscriptionCalls()).toHaveLength(1)
        await vi.advanceTimersByTimeAsync(500)
        expect(subscriptionCalls()).toHaveLength(2)
        expect(connected).toHaveBeenCalledOnce()
        expect(subscriptionCalls()[1]!.body).toEqual({ topics: ['own_ticks'] })
    })

    it('gives up on a subscription the server refuses', async () => {
        vi.useFakeTimers()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        track(subscribeRealtime('own_ticks', vi.fn()))
        api.respond({ status: 400, data: {} }, 400)
        await connectWithFakeTimers('c1')
        await vi.advanceTimersByTimeAsync(60_000)
        expect(subscriptionCalls()).toHaveLength(1)
    })

    it('starts the retry backoff over on a new connection', async () => {
        vi.useFakeTimers()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        track(subscribeRealtime('own_ticks', vi.fn()))
        api.respond({ status: 503, data: {} }, 503)
        api.respond({ status: 503, data: {} }, 503)
        await connectWithFakeTimers('c1')
        await vi.advanceTimersByTimeAsync(1000)
        expect(subscriptionCalls()).toHaveLength(2)
        api.respond({ status: 503, data: {} }, 503)
        await connectWithFakeTimers('c2')
        expect(subscriptionCalls()).toHaveLength(3)
        await vi.advanceTimersByTimeAsync(1000)
        expect(subscriptionCalls()).toHaveLength(4)
    })

    it('sends one subscription at a time and then the latest topics', async () => {
        track(subscribeRealtime('own_ticks', vi.fn()))
        let answer!: (response: Response) => void
        api.fetchMock.mockImplementationOnce(
            () => new Promise<Response>((resolve) => (answer = resolve)),
        )
        await connect('c1')
        track(subscribeRealtime('gym:g1', vi.fn()))
        track(subscribeRealtime('gym:g2', vi.fn()))
        await new Promise((resolve) => setTimeout(resolve, 10))
        expect(subscriptionCalls()).toHaveLength(1)

        answer(jsonResponse({}))
        await vi.waitFor(() => expect(subscriptionCalls()).toHaveLength(2))
        expect(subscriptionCalls()[1]!.body).toEqual({
            topics: ['gym:g1', 'gym:g2', 'own_ticks'],
        })
    })

    it('reopens a closed stream after its last event and reloads only on resync', async () => {
        const connected = vi.fn()
        track(onConnect(connected))
        track(subscribeRealtime('own_ticks', vi.fn()))
        await connect('c1')
        stream().dispatchEvent(
            new MessageEvent('own_ticks', { data: '{}', lastEventId: '7' }),
        )
        vi.useFakeTimers()
        stream().readyState = FakeEventSource.CLOSED
        stream().dispatchEvent(new Event('error'))
        await vi.advanceTimersByTimeAsync(6000)
        vi.useRealTimers()
        expect(stream().url).toBe('/api/realtime?lastEventId=7')

        await connect('c2')
        await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(2))
        expect(connected).toHaveBeenLastCalledWith(false)

        stream().dispatchEvent(new MessageEvent('resync', { data: '{}' }))
        expect(connected).toHaveBeenLastCalledWith(true)
    })
})

describe('useRealtime', () => {
    it('subscribes on mount, follows the topic and releases on unmount', async () => {
        const topic = ref('own_ticks')
        const handler = vi.fn()
        const wrapper = mount(
            defineComponent({
                setup() {
                    useRealtime(topic, handler)
                    return () => h('div')
                },
            }),
        )
        stream().emit('own_ticks', { action: 'create' })
        expect(handler).toHaveBeenCalledTimes(1)

        topic.value = 'followed_ticks'
        await nextTick()
        stream().emit('own_ticks', { action: 'create' })
        stream().emit('followed_ticks', { action: 'create' })
        expect(handler).toHaveBeenCalledTimes(2)

        wrapper.unmount()
        stream().emit('followed_ticks', { action: 'create' })
        expect(handler).toHaveBeenCalledTimes(2)
    })

    it('drops events while deactivated and reloads once on activate', async () => {
        const onEvent = vi.fn()
        const resync = vi.fn()
        const show = ref(true)
        const Child = defineComponent({
            setup() {
                useRealtime('gym_changes:g1', onEvent, { resync })
                return () => h('div')
            },
        })
        const wrapper = mount(
            defineComponent({
                setup: () => () =>
                    h(KeepAlive, null, [show.value ? h(Child) : null]),
            }),
        )

        stream().emit('gym_changes:g1', { action: 'update' })
        expect(onEvent).toHaveBeenCalledTimes(1)

        show.value = false
        await nextTick()
        stream().emit('gym_changes:g1', { action: 'update' })
        expect(onEvent).toHaveBeenCalledTimes(1)
        expect(resync).not.toHaveBeenCalled()

        show.value = true
        await nextTick()
        expect(resync).toHaveBeenCalledTimes(1)

        show.value = false
        await nextTick()
        show.value = true
        await nextTick()
        expect(resync).toHaveBeenCalledTimes(1)
        wrapper.unmount()
    })

    it('drops a pending live refresh when the component unmounts', async () => {
        const refresh = vi.fn(async () => {})
        const wrapper = mount(
            defineComponent({
                setup() {
                    useLiveRefresh('own_ticks', refresh, { delayMs: 10 })
                    return () => h('div')
                },
            }),
        )
        stream().emit('own_ticks', { action: 'create' })
        wrapper.unmount()
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(refresh).not.toHaveBeenCalled()
    })
})
