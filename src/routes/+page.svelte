<script>
  import CohortAnalytics from '$lib/CohortAnalytics.svelte'
  import DailyActiveUsers from '$lib/DailyActiveUsers.svelte'
  import UserInspector from '$lib/UserInspector.svelte'
</script>

<div class="space-y-6">
  <div class="grid grid-cols-1 lg:grid-cols-3 gap-x-8 gap-y-6 items-start">
    <div class="lg:col-span-2"><DailyActiveUsers /></div>
    <CohortAnalytics />
  </div>

  <UserInspector />
</div>
