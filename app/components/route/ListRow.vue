<template>
    <LayoutListRow
        :to="gymPath(`/route?id=${route.id}`)"
        :data-testid="`route-card-${route.id}`"
    >
        <RouteSummary
            :route="route"
            :ticked="ticked"
            class="flex-1"
            data-testid="route-view"
        >
            <template #markers>
                <TaskDefectMarker :severity="defect" size="sm" />
                <RouteRatedMarker v-if="route.has_ratings" size="sm" />
                <UBadge
                    v-if="route.archived"
                    size="sm"
                    color="neutral"
                    variant="outline"
                    >{{ $t('filter.archived') }}</UBadge
                >
            </template>
            <template v-if="removalDate || meta" #meta>
                <span
                    v-if="removalDate"
                    class="text-warning"
                    data-testid="route-card-out-soon"
                    >{{ $t('routes.outSoon', { date: removalDate }) }}</span
                >
                <template v-if="removalDate && meta"> · </template>
                <span data-testid="route-card-meta">{{ meta }}</span>
            </template>
        </RouteSummary>
        <UIcon
            name="i-lucide-chevron-right"
            class="size-5 shrink-0 text-muted"
            aria-hidden="true"
        />
    </LayoutListRow>
</template>

<script setup lang="ts">
import type { RouteListItem } from '~/types/models'
import type { DefectSeverity } from '~/utils/tasks'
import {
    formatAnchorPoint,
    formatDate,
    hasAnchorPoint,
    locationName,
    wallName,
} from '#shared/utils/formatting'
import { formatNumber } from '#shared/utils/number'

const props = defineProps<{
    route: RouteListItem
    ticked?: boolean
    defect?: DefectSeverity
}>()

const gymPath = useGymPath()
const { t, locale } = useI18n()

const removalDate = computed(() =>
    props.route.archived
        ? ''
        : formatDate(props.route.removal_planned_for, {
              locale: locale.value,
          }),
)
const meta = computed(() =>
    [
        wallName(props.route) || locationName(props.route),
        hasAnchorPoint(props.route.anchor_point) &&
            `${t('climbing.anchor_point')} ${formatAnchorPoint(props.route.anchor_point)}`,
        typeof props.route.score === 'number' &&
            `★ ${formatNumber(props.route.score, locale.value)}`,
    ]
        .filter(Boolean)
        .join(' · '),
)
</script>
