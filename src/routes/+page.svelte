<script>
  import CohortAnalytics from '$lib/CohortAnalytics.svelte'
  import DailyActiveUsers from '$lib/DailyActiveUsers.svelte'
  import UserInspector from '$lib/UserInspector.svelte'
</script>

<div class="flex flex-col gap-6 lg:flex-row lg:items-start">
  <div class="min-w-0 flex-1 space-y-6">
    <DailyActiveUsers />
    <UserInspector />
  </div>
  <div class="w-full shrink-0 lg:w-80">
    <CohortAnalytics />
  </div>
</div>
