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
    return Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date))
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

<section class="space-y-1 min-w-0">
  <h2 class="font-medium text-neutral-700">First visit sign-up rate</h2>
  {#if loading}
    <p class="text-[15px] text-neutral-500">Loading…</p>
  {:else if error}
    <p class="text-[15px] text-red-600">Failed to load: {error}</p>
  {:else if conversion.length === 0}
    <p class="text-[15px] text-neutral-500">
      No daily data yet — it appears after the next nightly snapshot run.
    </p>
  {:else}
    <div class="inline-grid grid-cols-[auto_auto_auto_auto] font-mono text-[14px] tabular-nums">
      {#each ['Date', 'Visits', 'Sign-ups', 'Rate'] as h, i (h)}
        <span class="px-2 py-0.5 font-medium text-neutral-500 bg-neutral-50 border-b border-neutral-200 {i > 0 ? 'text-right' : ''}">{h}</span>
      {/each}
      {#each conversion as c (c.date)}
        <button
          type="button"
          class="col-span-4 grid cursor-pointer grid-cols-subgrid border-0 bg-transparent p-0 text-left font-[inherit] text-inherit hover:bg-neutral-50"
          aria-label="View visitors for {c.date}"
          onclick={() => openDay(c)}
        >
          <span class="px-2 py-0.5 text-left">{c.date}</span>
          <span class="px-2 py-0.5 text-right">{c.total}</span>
          <span class="px-2 py-0.5 text-right">{c.converted}</span>
          <span class="px-2 py-0.5 text-right">{((c.converted / c.total) * 100).toFixed(1)}%</span>
        </button>
      {/each}
    </div>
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
