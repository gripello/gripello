import { defineConfig, PluginOption } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import path from 'node:path'

const importMetaFlags: Record<string, string> = {
    'import.meta.dev': '(process.env.NODE_ENV !== "production")',
    'import.meta.server': '(process.server === true)',
    'import.meta.client': '(process.server !== true)',
}

// vmThreads reuses one happy-dom per worker; these break inside a vm context (cross-realm typed arrays, process.env.TZ) or run typed-array loops ~40× slower
const NEEDS_OWN_PROCESS = [
    'test/server/tag-qr.spec.ts',
    'test/shared/formatting.spec.ts',
    'test/utils/qrTracking.spec.ts',
    'test/utils/routeImportTimeZones.spec.ts',
    'test/shared/openingHours.spec.ts',
    'test/shared/logbookTimeZone.spec.ts',
    'test/server/routeSheetExports.spec.ts',
    'test/server/routeTag.spec.ts',
    'test/server/pdfUnicode.spec.ts',
    'test/server/gradeScalePdf.spec.ts',
    'test/server/gradeScaleRoute.spec.ts',
    'test/components/RouteFormDialog.spec.ts',
]

const importMetaPolyfill = (): PluginOption => ({
    name: 'import-meta-polyfill',
    enforce: 'pre',
    transform(code) {
        const hits = Object.keys(importMetaFlags).filter((flag) =>
            code.includes(flag),
        )
        if (!hits.length) {
            return null
        }

        return hits.reduce(
            (out, flag) => out.replaceAll(flag, importMetaFlags[flag]),
            code,
        )
    },
})

export default defineConfig({
    plugins: [vue(), importMetaPolyfill()],
    resolve: {
        alias: {
            '~': path.resolve(import.meta.dirname, 'app'),
            '@': path.resolve(import.meta.dirname, 'app'),
            '#shared': path.resolve(import.meta.dirname, 'shared'),
            '#imports': path.resolve(
                import.meta.dirname,
                'test/__stubs__/imports.ts',
            ),
        },
    },
    test: {
        environment: 'happy-dom',
        testTimeout: 15_000,
        globals: true,
        setupFiles: ['./test/setup.ts'],
        projects: [
            {
                extends: true,
                test: {
                    name: 'vm',
                    pool: 'vmThreads',
                    include: ['test/**/*.spec.ts'],
                    exclude: NEEDS_OWN_PROCESS,
                },
            },
            {
                extends: true,
                test: {
                    name: 'forks',
                    pool: 'forks',
                    include: NEEDS_OWN_PROCESS,
                },
            },
        ],
        coverage: {
            reporter: ['text-summary', 'lcov', 'cobertura'],
            include: ['app/**/*.{ts,vue}', 'shared/**/*.ts', 'server/**/*.ts'],
            reportOnFailure: true,
        },
    },
})
