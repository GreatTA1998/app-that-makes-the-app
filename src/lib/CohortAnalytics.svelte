<script lang="ts">
  import { onMount } from 'svelte'
  import { httpsCallable } from 'firebase/functions'
  import { getStorage, ref, listAll } from 'firebase/storage'
  import { getFirestoreCollection } from '$lib/db/helpers.js'
  import { functions } from '$lib/db/init.js'
  import ConversionDayDialog from '$lib/ConversionDayDialog.svelte'

  // Daily conversion is stored on the monthly docs (already readable) so this
  // dashboard does not need extra Firestore rules. Today is live Auth, not the
  // nightly close — so a visit from a minute ago can open its recording.
  type MonthDoc = {
    month: string // 'YYYY-MM'
    conversionByDay?: Record<string, {
      total: number
      converted: number
      visitorEmails?: Record<string, string | null>
    }>
  }

  type DayStats = {
    date: string
    total: number
    converted: number
    visitorEmails?: Record<string, string | null>
  }

  type Visitor = {
    uid: string
    email: string | null
    hasRecording: boolean
    createdAt?: string
  }

  let months = $state.raw<MonthDoc[]>([])
  let liveToday = $state.raw<DayStats | null>(null)
  let loading = $state(true)
  let error = $state<string | null>(null)
  let selected = $state<DayStats | null>(null)
  let openKey = $state(0)
  let visitors = $state.raw<Visitor[]>([])
  let visitorsLoading = $state(false)
  let visitorsError = $state<string | null>(null)
  let recordedUids = $state.raw<Set<string> | null>(null)

  function utcToday () {
    return new Date().toISOString().slice(0, 10)
  }

  function dayFromEmails (date: string, emails: Record<string, string | null>): DayStats | null {
    const total = Object.keys(emails).length
    if (total <= 0) return null
    return {
      date,
      total,
      converted: Object.values(emails).filter(Boolean).length,
      visitorEmails: emails
    }
  }

  async function fetchVisitorEmails (date: string) {
    const call = httpsCallable<{ date: string }, {
      visitorEmails: Record<string, string | null>
      visitorCreatedAt?: Record<string, string>
    }>(functions, 'getConversionVisitors')
    const { data } = await call({ date })
    return data
  }

  let lastTodayFetch = 0

  async function loadToday () {
    const now = Date.now()
    if (now - lastTodayFetch < 15_000) return
    lastTodayFetch = now
    const date = utcToday()
    try {
      liveToday = dayFromEmails(date, (await fetchVisitorEmails(date)).visitorEmails)
    } catch {
      // Historical rows still work if the live Auth read fails.
    }
  }

  onMount(async () => {
    try {
      const docs = (await getFirestoreCollection('/analyticsMonthly')) as MonthDoc[]
      months = docs.sort((a, b) => a.month.localeCompare(b.month))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      loading = false
    }
    loadToday()
  })

  // Newest first for the sticky rail; older days scroll underneath the header.
  const conversion = $derived.by(() => {
    const byDay: Record<string, DayStats> = {}
    for (const m of months) {
      for (const [date, stats] of Object.entries(m.conversionByDay ?? {})) {
        if ((stats.total ?? 0) <= 0) continue
        byDay[date] = {
          date,
          total: stats.total,
          converted: stats.converted,
          visitorEmails: stats.visitorEmails
        }
      }
    }
    if (liveToday) byDay[liveToday.date] = liveToday
    return Object.values(byDay).sort((a, b) => b.date.localeCompare(a.date))
  })

  const last14 = $derived(conversion.slice(0, 14))
  const rate14 = $derived.by(() => {
    let visits = 0
    let signed = 0
    for (const d of last14) {
      visits += d.total
      signed += d.converted
    }
    if (visits <= 0) return null
    return { rate: (signed / visits) * 100, visits, signed }
  })

  async function loadRecordedUids () {
    const listed = await listAll(ref(getStorage(), 'rrweb'))
    recordedUids = new Set([
      ...listed.items.map((item) => item.name.replace(/\.json$/, '')),
      ...listed.prefixes.map((p) => p.name)
    ])
  }

  function rememberVisitorEmails (date: string, emails: Record<string, string | null>) {
    months = months.map((m) => {
      if (m.month !== date.slice(0, 7)) return m
      const day = m.conversionByDay?.[date]
      if (!day) return m
      return {
        ...m,
        conversionByDay: {
          ...m.conversionByDay,
          [date]: { ...day, visitorEmails: emails }
        }
      }
    })
  }

  async function openDay (day: DayStats) {
    selected = day
    openKey += 1
    visitors = []
    visitorsError = null
    visitorsLoading = true
    try {
      const today = utcToday()
      const { visitorEmails: emails, visitorCreatedAt = {} } = await fetchVisitorEmails(day.date)
      if (day.date === today) {
        const next = dayFromEmails(today, emails)
        liveToday = next
        if (next && selected?.date === day.date) selected = next
      } else {
        rememberVisitorEmails(day.date, emails)
      }
      await loadRecordedUids()
      if (selected?.date !== day.date) return
      const recorded = recordedUids ?? new Set<string>()
      const rows = Object.entries(emails).map(([uid, email]) => ({
        uid,
        email,
        hasRecording: recorded.has(uid),
        createdAt: visitorCreatedAt[uid]
      }))
      rows.sort((a, b) => {
        if (!a.createdAt && !b.createdAt) return 0
        if (!a.createdAt) return 1
        if (!b.createdAt) return -1
        return b.createdAt.localeCompare(a.createdAt)
      })
      visitors = rows
    } catch (e) {
      if (selected?.date !== day.date) return
      visitorsError = e instanceof Error ? e.message : String(e)
    } finally {
      if (selected?.date === day.date) visitorsLoading = false
    }
  }
</script>

<svelte:window onfocus={loadToday} />

<section
  class="flex min-w-0 flex-col overflow-hidden rounded-md border border-neutral-200 bg-white lg:sticky lg:top-3 lg:max-h-[min(32.5rem,calc(100vh-4rem))]"
>
  <div class="shrink-0 border-b border-neutral-200 px-3 pb-2 pt-3">
    <h2 class="font-medium text-neutral-700">First visit sign-up rate</h2>
    {#if rate14}
      <div class="mt-1.5 flex items-baseline gap-2">
        <span class="text-[22px] font-semibold tabular-nums tracking-tight">{rate14.rate.toFixed(1)}%</span>
        <span class="font-mono text-[11px] text-neutral-500"
          >{last14.length}d avg · {rate14.visits} visits</span
        >
      </div>
    {/if}
  </div>

  {#if loading}
    <p class="px-3 py-2 text-[15px] text-neutral-500">Loading…</p>
  {:else if error}
    <p class="px-3 py-2 text-[15px] text-red-600">Failed to load: {error}</p>
  {:else if conversion.length === 0}
    <p class="px-3 py-2 text-[15px] text-neutral-500">
      No daily data yet — it appears after the next nightly snapshot run.
    </p>
  {:else}
    <div class="min-h-0 flex-1 overflow-y-auto">
      <table class="w-full border-collapse font-mono text-[13px] tabular-nums">
        <thead>
          <tr>
            {#each ['Date', 'Visits', 'Sign-ups', 'Rate'] as h, i (h)}
              <th
                class="sticky top-0 z-[1] border-b border-neutral-200 bg-neutral-50 px-2.5 py-1 font-medium text-neutral-500 {i > 0
                  ? 'text-right'
                  : 'text-left'}"
              >
                {h}
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each conversion as c (c.date)}
            <tr
              class="cursor-pointer hover:bg-neutral-50"
              onclick={() => openDay(c)}
              onkeydown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  openDay(c)
                }
              }}
              tabindex="0"
              role="button"
              aria-label="View visitors for {c.date}"
            >
              <td class="px-2.5 py-0.5 text-left text-neutral-600">{c.date}</td>
              <td class="px-2.5 py-0.5 text-right">{c.total}</td>
              <td class="px-2.5 py-0.5 text-right">{c.converted}</td>
              <td class="px-2.5 py-0.5 text-right">{((c.converted / c.total) * 100).toFixed(1)}%</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="shrink-0 border-t border-neutral-200 px-3 py-2 font-mono text-[11px] text-neutral-400">
      Sticky header · scroll for history
    </p>
  {/if}

  <ConversionDayDialog
    date={selected?.date ?? ''}
    total={selected?.total ?? 0}
    converted={selected?.converted ?? 0}
    visitors={selected ? visitors : []}
    loading={!!selected && visitorsLoading}
    error={selected ? visitorsError : null}
    {openKey}
    onclose={() => {
      selected = null
      openKey = 0
    }}
  />
</section>
