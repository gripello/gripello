import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useRouteExport } from '~/composables/useRouteExport'
import { MAX_SHEET_ROUTES, MAX_TAG_ROUTES } from '#shared/utils/routeExport'
import { saveBlob } from '~/utils/download'

vi.mock('~/utils/download', () => ({ saveBlob: vi.fn() }))

const notifyError = vi.fn()
const fetchMock = vi.fn()
vi.stubGlobal('useNotification', () => ({ error: notifyError }))
vi.stubGlobal('useCurrentGymId', () => ref('gym1'))
vi.stubGlobal('ref', ref)
vi.stubGlobal('fetch', fetchMock)

const ids = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`)

beforeEach(() => {
    notifyError.mockReset()
    fetchMock.mockReset()
})

describe('useRouteExport', () => {
    it('refuses selections above the server caps before requesting', async () => {
        const exporter = useRouteExport()
        await exporter.exportPdf(ids(MAX_TAG_ROUTES + 1), {} as never)
        await exporter.exportXlsx(ids(MAX_SHEET_ROUTES + 1), {} as never)
        await exporter.exportJson(ids(MAX_SHEET_ROUTES + 1))
        expect(fetchMock).not.toHaveBeenCalled()
        expect(notifyError).toHaveBeenCalledTimes(3)
        expect(notifyError).toHaveBeenCalledWith('export.tooMany')
    })

    it('sends a selection at the cap', async () => {
        fetchMock.mockResolvedValue(new Response('boom', { status: 500 }))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        await useRouteExport().exportPdf(ids(MAX_TAG_ROUTES), {} as never)
        expect(fetchMock).toHaveBeenCalledOnce()
    })

    it('names the json download in the ui language and sends the locale', async () => {
        fetchMock.mockResolvedValue(Response.json([{ location: 'Hall' }]))
        await useRouteExport().exportJson(['r1'])

        const body = JSON.parse(fetchMock.mock.calls[0]![1].body)
        expect(body).toMatchObject({ ids: ['r1'], gym: 'gym1', locale: 'en' })
        const [blob, name] = vi.mocked(saveBlob).mock.calls[0]!
        expect(name).toMatch(/^export\.fileName-.*\.json$/)
        expect(JSON.parse(await blob.text())).toEqual([{ location: 'Hall' }])
    })
})
