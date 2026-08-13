<script lang="ts">
  import { onMount } from 'svelte'
  import { getFirestoreCollection } from '$lib/db/helpers.js'

  // Daily conversion is stored on the monthly docs (already readable) so this
  // dashboard does not need extra Firestore rules.
  type MonthDoc = {
    month: string // 'YYYY-MM'
    conversionByDay?: Record<string, { total: number; converted: number }>
  }

  let months = $state.raw<MonthDoc[]>([])
  let loading = $state(true)
  let error = $state<string | null>(null)

  onMount(async () => {
    try {
      const docs = (await getFirestoreCollection('/analyticsMonthly')) as MonthDoc[]
      months = docs.sort((a, b) => a.month.localeCompare(b.month))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      loading = false
    }
  })

  const conversion = $derived.by(() => {
    const byDay: Record<string, { date: string; total: number; converted: number }> = {}
    for (const m of months) {
      for (const [date, stats] of Object.entries(m.conversionByDay ?? {})) {
        if ((stats.total ?? 0) <= 0) continue
        byDay[date] = { date, total: stats.total, converted: stats.converted }
      }
    }
    return Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date))
  })
</script>

<section class="space-y-1 min-w-0">
  <h2 class="font-medium text-neutral-700">Home page conversion</h2>
  {#if loading}
    <p class="text-[15px] text-neutral-500">Loading…</p>
  {:else if error}
    <p class="text-[15px] text-red-600">Failed to load: {error}</p>
  {:else if conversion.length === 0}
    <p class="text-[15px] text-neutral-500">
      No daily data yet — it appears after the next nightly snapshot run.
    </p>
  {:else}
    <table class="border-collapse font-mono text-[14px] tabular-nums">
      <thead>
        <tr>
          {#each ['Date', 'Visits', 'Sign-ups', 'Rate'] as h (h)}
            <th class="px-2 py-0.5 text-left font-medium text-neutral-500 bg-neutral-50 border-b border-neutral-200">{h}</th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each conversion as c (c.date)}
          <tr>
            <td class="px-2 py-0.5">{c.date}</td>
            <td class="px-2 py-0.5 text-right">{c.total}</td>
            <td class="px-2 py-0.5 text-right">{c.converted}</td>
            <td class="px-2 py-0.5 text-right">{((c.converted / c.total) * 100).toFixed(1)}%</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>
