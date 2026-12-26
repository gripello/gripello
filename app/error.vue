<template>
    <UApp>
        <div class="app-root fontbody">
            <NuxtLayout>
                <div class="error-page flex items-center justify-center px-4">
                    <div class="text-center" data-testid="error-page">
                        <p class="error-code" data-testid="error-status">
                            {{ status }}
                        </p>

                        <h1 class="mb-8 text-2xl font-bold">
                            {{ title }}
                        </h1>
                        <p
                            v-if="subtitle"
                            class="-mt-6 mb-8 text-sm text-muted"
                        >
                            {{ subtitle }}
                        </p>

                        <div class="flex flex-wrap justify-center gap-3">
                            <UButton
                                color="primary"
                                size="xl"
                                icon="i-lucide-house"
                                class="font-semibold"
                                data-testid="error-home"
                                @click="goHome"
                            >
                                {{ $t('actions.back_to_home') }}
                            </UButton>
                            <UButton
                                v-if="!isNotFound"
                                variant="ghost"
                                color="neutral"
                                size="xl"
                                icon="i-lucide-refresh-cw"
                                data-testid="error-retry"
                                @click="retry"
                            >
                                {{ $t('errors.retry') }}
                            </UButton>
                        </div>
                    </div>
                </div>
            </NuxtLayout>
        </div>
    </UApp>
</template>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const { t, locale } = useI18n()

const status = computed(() => props.error.status ?? 500)
const isNotFound = computed(() => status.value === 404)
const offline = ref(false)
const unknownGym = computed(
    () =>
        (props.error.data as { reason?: string } | undefined)?.reason === 'gym',
)
const title = computed(() => {
    if (unknownGym.value) return t('gym.notFound')
    if (isNotFound.value) return t('errors.notFound.title')
    return offline.value ? t('errors.offline.title') : t('errors.server.title')
})
const subtitle = computed(() => {
    if (isNotFound.value) return ''
    return offline.value
        ? t('errors.offline.subtitle')
        : t('errors.server.subtitle')
})

const goHome = () => clearError({ redirect: '/' })
const retry = () => reloadNuxtApp()
const markOffline = () => (offline.value = true)

onMounted(() => {
    offline.value = !navigator.onLine
    useEventListener('offline', markOffline)
    if (!isNotFound.value) useEventListener('online', retry)
})
useBrowserChrome()
useHead({
    htmlAttrs: { lang: locale },
    title: computed(() =>
        isNotFound.value ? t('page.title.notFound') : title.value,
    ),
})
</script>

<style scoped>
.error-page {
    min-height: 70vh;
}

.error-code {
    font-size: clamp(4.5rem, 14vw, 7.5rem);
    font-weight: 800;
    line-height: 1;
    letter-spacing: -0.04em;
    margin-bottom: 16px;
    color: var(--ui-text-muted);
}
</style>
