<script>
  import CohortAnalytics from '$lib/CohortAnalytics.svelte'
  import DailyActiveUsers from '$lib/DailyActiveUsers.svelte'
  import UserInspector from '$lib/UserInspector.svelte'
</script>

<div class="space-y-6">
  <div class="grid grid-cols-1 items-start gap-x-6 gap-y-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
    <DailyActiveUsers />
    <CohortAnalytics />
  </div>

  <UserInspector />
</div>
