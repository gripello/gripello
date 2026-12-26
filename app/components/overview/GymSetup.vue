<template>
    <LayoutPanel
        v-if="team && doneCount < steps.length"
        :title="$t('gymSetup.title')"
        flush
        data-testid="gym-setup"
    >
        <template #actions>
            <span
                class="text-sm font-medium text-muted"
                data-testid="gym-setup-progress"
                >{{ doneCount }}/{{ steps.length }}</span
            >
        </template>
        <LayoutListGroup flush>
            <LayoutListRow
                v-for="step in steps"
                :key="step.key"
                :to="step.done ? undefined : gymPath(step.to)"
                :data-testid="`gym-setup-${step.key}`"
                :data-done="step.done"
            >
                <UIcon
                    :name="
                        step.done ? 'i-lucide-circle-check' : 'i-lucide-circle'
                    "
                    class="size-5 shrink-0"
                    :class="step.done ? 'text-success' : 'text-muted'"
                    :role="step.done ? 'img' : undefined"
                    :aria-label="step.done ? $t('gymSetup.done') : undefined"
                />
                <span
                    class="min-w-0 flex-1"
                    :class="step.done ? 'text-muted' : 'font-medium'"
                    >{{ $t(step.label) }}</span
                >
                <UIcon
                    v-if="!step.done"
                    name="i-lucide-chevron-right"
                    class="size-5 shrink-0 text-muted"
                    aria-hidden="true"
                />
            </LayoutListRow>
        </LayoutListGroup>
    </LayoutPanel>
</template>

<script setup lang="ts">
import { listLocations } from '~/api/routes'
import { listInvites, listMembers } from '~/api/members'
import type { GymRecord } from '~/types/models'
import { gymSetupSteps } from '~/utils/gymSetup'

const props = defineProps<{ gym: GymRecord; routeCount: number }>()

const gymPath = useGymPath()
const { can } = usePermissions()

const { data: team, refresh } = useLazyAsyncData(
    'gym-setup',
    async () => {
        const mayManageUsers = can('manage_users')
        const [locations, members, invites] = await Promise.all([
            listLocations(props.gym.id),
            mayManageUsers
                ? listMembers(props.gym.id, { page: 1, limit: 2 })
                : null,
            mayManageUsers ? listInvites(props.gym.id) : null,
        ])
        return {
            locations,
            size: (members?.items.length ?? 0) + (invites?.length ?? 0),
        }
    },
    { server: false, default: () => null },
)
onActivated(refresh)

const steps = computed(() =>
    gymSetupSteps(
        {
            gym: props.gym,
            locations: team.value?.locations ?? [],
            routeCount: props.routeCount,
            teamSize: team.value?.size ?? 0,
        },
        can,
    ),
)
const doneCount = computed(() => steps.value.filter((step) => step.done).length)
</script>
