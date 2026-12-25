<template>
    <UTooltip :text="$t('routes.view')">
        <UButton
            class="icon-btn"
            :to="gymPath(`/route?id=${routeId}`)"
            variant="soft"
            color="neutral"
            icon="i-lucide-chevron-right"
            :aria-label="$t('routes.view')"
            data-testid="route-view"
        />
    </UTooltip>
</template>

<script setup lang="ts">
const gymPath = useGymPath()
defineProps<{ routeId: string }>()
</script>
