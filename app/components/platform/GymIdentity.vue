<template>
    <div class="flex min-w-0 items-center gap-3">
        <span
            v-if="logoUrl"
            class="inline-flex size-10 shrink-0 items-center justify-center p-1"
            :class="logoChipClass(gym.page_logo)"
        >
            <img :src="logoUrl" alt="" class="size-full object-contain" />
        </span>
        <span
            v-else
            class="inline-flex size-10 shrink-0 items-center justify-center rounded-md text-xs font-bold text-white"
            :style="{ backgroundColor: avatarColor(title) }"
        >
            {{ nameInitials(title) }}
        </span>
        <div class="min-w-0 flex-1">
            <div class="flex min-w-0 items-center gap-2">
                <span class="truncate text-sm font-semibold text-highlighted">
                    {{ title }}
                </span>
                <UBadge
                    v-if="!gym.active"
                    color="neutral"
                    variant="soft"
                    size="sm"
                    class="shrink-0"
                    :data-testid="`platform-gym-inactive-${gym.slug}`"
                >
                    {{ $t('platform.gyms.inactive') }}
                </UBadge>
                <UBadge
                    v-if="trial"
                    :color="trial.ended ? 'warning' : 'info'"
                    variant="soft"
                    size="sm"
                    class="shrink-0"
                    :data-testid="`platform-gym-trial-${gym.slug}`"
                >
                    {{
                        trial.ended
                            ? $t('trial.ended')
                            : $t('trial.daysLeft', trial.daysLeft)
                    }}
                </UBadge>
                <UBadge
                    v-if="gym.active && gym.hidden"
                    color="neutral"
                    variant="soft"
                    size="sm"
                    icon="i-lucide-eye-off"
                    class="shrink-0"
                    :data-testid="`platform-gym-hidden-${gym.slug}`"
                >
                    {{ $t('platform.gyms.invisible') }}
                </UBadge>
            </div>
            <div class="truncate font-mono text-xs text-muted">
                /{{ gym.slug }}
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { THUMBS } from '#shared/utils/thumbs'
import { fileUrl } from '~/api/client'
import type { GymRecord } from '~/types/models'
import { avatarColor, nameInitials } from '~/utils/avatar'
import { logoChipClass } from '~/utils/gymLogo'
import { gymTitle } from '~/utils/gymNames'
import { gymTrial } from '~/utils/gymTrial'

const props = defineProps<{ gym: GymRecord }>()
const hydrated = useHydrated()
const trial = computed(() => (hydrated.value ? gymTrial(props.gym) : null))

const title = computed(() => gymTitle(props.gym))
const logoUrl = computed(() =>
    fileUrl('gyms', props.gym, props.gym.page_logo, { thumb: THUMBS.logo }),
)
</script>
