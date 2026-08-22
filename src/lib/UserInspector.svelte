<script lang="ts">
  import { onMount } from 'svelte'
  import { collection, getDocs, query, orderBy, limit } from 'firebase/firestore'
  import { httpsCallable } from 'firebase/functions'
  import { db, functions } from '$lib/db/init.js'
  import { getFirestoreCollection, getFirestoreQuery, createFirestoreQuery } from '$lib/db/helpers.js'
  import TrendChart from '$lib/TrendChart.svelte'
  import MetricInfo from '$lib/MetricInfo.svelte'
  import SendEmail from '$lib/SendEmail.svelte'
  import RecordingPlayer from '$lib/RecordingPlayer.svelte'
  import { getStorage, ref, getMetadata } from 'firebase/storage'

  // Profile docs at analytics/{uid}, refreshed by the daily snapshot function.
  type Profile = {
    uid: string
    email: string | null
    cohort: string
    lastRefreshedAt: string | null
    lastEmailedAt?: string | null
    lastEmailedSubject?: string | null
    taskCount: number
    taskCountChange?: number | null
  }
  type ErrorLog = {
    id: string
    subject?: string
    content?: string
    utc?: string // date only, e.g. '2026-07-07' — the logger doesn't record time of day
    timezone?: string
    userAgent?: string
  }
  type TaskCountDoc = { dateISO: string; count: number }

  let profiles = $state.raw<Profile[]>([])
  let loading = $state(true)
  let error = $state<string | null>(null)
  let selected = $state<Profile | null>(null)
  let logs = $state.raw<ErrorLog[]>([])
  let logsLoading = $state(false)
  let expandedLogs = $state<Record<string, boolean>>({})
  let taskSeries = $state.raw<{ date: string; count: number }[]>([])
  let taskSeriesLoading = $state(false)
  let refreshing = $state(false)
  let refreshError = $state<string | null>(null)
  let checkedUids = $state<string[]>([])
  let recordingUid = $state('')

  const allChecked = $derived(profiles.length > 0 && profiles.every((p) => checkedUids.includes(p.uid)))
  const someChecked = $derived(checkedUids.length > 0 && !allChecked)

  function toggleAll () {
    checkedUids = allChecked ? [] : profiles.map((p) => p.uid)
  }

  function markEmailed (rows: { uid: string; lastEmailedAt: string; lastEmailedSubject: string }[]) {
    const byUid = Object.fromEntries(rows.map((r) => [r.uid, r]))
    profiles = profiles.map((p) => (byUid[p.uid] ? { ...p, ...byUid[p.uid] } : p))
    if (selected && byUid[selected.uid]) selected = { ...selected, ...byUid[selected.uid] }
  }

  onMount(async () => {
    try {
      await loadProfiles()
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      loading = false
    }
  })

  async function loadProfiles () {
    const docs = (await getFirestoreCollection('/analytics')) as Profile[]
    profiles = docs
      .filter((d) => d.email) // no email = anonymous account from the home page
      .filter((d) => daysAgo(d.lastRefreshedAt) <= 31) // hide users inactive > 1 month
      .sort((a, b) =>
        // Rank by the same day buckets the table displays ("today", "1d ago", …),
        // then break ties by most recent cohort.
        daysAgo(a.lastRefreshedAt) - daysAgo(b.lastRefreshedAt) ||
        b.cohort.localeCompare(a.cohort)
      )
    loadDeltas()
  }

  // Re-copies live Auth lastRefreshTime into the profile docs (the daily
  // snapshot leaves them up to a day stale), then reloads the table.
  async function refreshActivity () {
    refreshing = true
    refreshError = null
    try {
      await httpsCallable(functions, 'refreshLastActive')()
      await loadProfiles()
    } catch (e) {
      refreshError = e instanceof Error ? e.message : String(e)
    } finally {
      refreshing = false
    }
  }

  // Δ 1d = difference between each user's two most recent daily snapshots.
  async function loadDeltas () {
    profiles = await Promise.all(
      profiles.map(async (p) => {
        const snap = await getDocs(
          query(collection(db, `analytics/${p.uid}/taskCounts`), orderBy('dateISO', 'desc'), limit(2))
        )
        const [latest, prev] = snap.docs.map((d) => d.data() as TaskCountDoc)
        return { ...p, taskCountChange: latest && prev ? latest.count - prev.count : null }
      })
    )
  }

  async function select (p: Profile) {
    selected = p
    expandedLogs = {}
    logsLoading = true
    taskSeriesLoading = true
    recordingUid = ''
    getMetadata(ref(getStorage(), `rrweb/${p.uid}/000000.json`))
      .catch(() => getMetadata(ref(getStorage(), `rrweb/${p.uid}.json`)))
      .then(() => { if (selected?.uid === p.uid) recordingUid = p.uid })
      .catch(() => {})
    loadTaskSeries(p)
    try {
      const fetched = (await getFirestoreQuery(
        createFirestoreQuery({ collectionPath: '/errors', criteriaTerms: ['uid', '==', p.uid] })
      )) as ErrorLog[]
      logs = fetched.sort((a, b) => (b.utc ?? '').localeCompare(a.utc ?? ''))
    } finally {
      logsLoading = false
    }
  }

  async function loadTaskSeries (p: Profile) {
    try {
      const docs = (await getFirestoreCollection(`/analytics/${p.uid}/taskCounts`)) as TaskCountDoc[]
      const totals = docs
        .map((d) => ({ date: d.dateISO, count: d.count }))
        .sort((a, b) => a.date.localeCompare(b.date))
      // Day-over-day delta; first snapshot has no prior day to diff against.
      const series = totals.slice(1).map((d, i) => ({
        date: d.date,
        count: d.count - totals[i].count,
      }))
      // A later click may have superseded this request.
      if (selected?.uid === p.uid) taskSeries = series
    } finally {
      if (selected?.uid === p.uid) taskSeriesLoading = false
    }
  }

  // Calendar days (in the viewer's timezone) since the timestamp, so "today"
  // means today and doesn't flip mid-afternoon like a rolling 24h window.
  // The display and sort must agree on this.
  function daysAgo (iso: string | null) {
    if (!iso) return Number.MAX_SAFE_INTEGER // "never" sorts last
    const then = new Date(iso)
    const now = new Date()
    const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    return Math.round((dayStart(now) - dayStart(then)) / 86_400_000)
  }

  function logTitle (content: string, subject?: string) {
    const message = content.match(/^message:\s*(.+)$/m)?.[1]?.trim()
    return message || subject || '(no subject)'
  }

  function logMeta (log: ErrorLog, title: string) {
    return [
      log.subject && log.subject !== title ? log.subject : null,
      log.userAgent ? describeAgent(log.userAgent) : null,
      log.timezone,
    ].filter(Boolean).join(' · ')
  }

  function delta (n: number | null | undefined) {
    if (n == null) return '—'
    if (n > 0) return `+${n}`
    return String(n)
  }

  function ago (iso: string | null) {
    if (!iso) return 'never'
    const days = daysAgo(iso)
    return days === 0 ? 'today' : `${days}d ago`
  }

  // Error logs only record a UTC calendar date (no time of day), so the finest
  // granularity we can show is whole days. Diff in UTC to match how it's stored.
  function errorAgo (utc: string | undefined) {
    if (!utc) return 'unknown date'
    const [y, m, d] = utc.split('-').map(Number)
    const now = new Date()
    const days = Math.round(
      (Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(y, m - 1, d)) / 86_400_000
    )
    if (days <= 0) return 'today'
    if (days === 1) return 'yesterday'
    return `${days}d ago`
  }

  // Condense a raw user agent string into e.g. "iPhone · Safari".
  function describeAgent (ua: string) {
    if (/Googlebot/i.test(ua)) return 'Googlebot'
    const device =
      /iPhone/.test(ua) ? 'iPhone'
      : /iPad/.test(ua) ? 'iPad'
      : /Android/.test(ua) ? 'Android'
      : /Macintosh/.test(ua) ? 'Mac'
      : /Windows/.test(ua) ? 'Windows'
      : /bot|crawler|spider/i.test(ua) ? 'Bot'
      : null
    const browser =
      /CriOS|Chrome\//.test(ua) ? 'Chrome'
      : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
      : /EdgiOS|Edg\//.test(ua) ? 'Edge'
      : /Safari\//.test(ua) ? 'Safari'
      : null
    if (device && browser) return `${device} · ${browser}`
    return device ?? browser ?? 'unknown device'
  }
</script>

<section class="space-y-2">
  <div class="flex items-center gap-1.5">
    <h1 class="text-lg font-semibold tracking-tight">Users</h1>
    <button
      type="button"
      class="inline-flex cursor-pointer items-center justify-center rounded p-0.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 disabled:opacity-50"
      disabled={refreshing}
      aria-busy={refreshing}
      aria-label={refreshing ? 'Refreshing activity' : 'Refresh activity'}
      title="Re-copy current Auth activity into the profiles; task counts are untouched"
      onclick={refreshActivity}
    >
      <svg
        class="size-4 {refreshing ? 'animate-spin' : ''}"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M13.5 8a5.5 5.5 0 1 1-1.61-3.89M13.5 2.5v3.2h-3.2"
          stroke="currentColor"
          stroke-width="1.25"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>
    {#if refreshError}
      <span class="text-[13px] text-red-600">Refresh failed: {refreshError}</span>
    {/if}
    <SendEmail
      people={profiles.filter((p): p is Profile & { email: string } => !!p.email)}
      bind:checkedUids
      onEmailed={markEmailed}
    />
  </div>

  {#if loading}
    <p class="text-[15px] text-neutral-500">Loading…</p>
  {:else if error}
    <p class="text-[15px] text-red-600">Failed to load: {error}</p>
  {:else if profiles.length === 0}
    <p class="text-[15px] text-neutral-500">
      No profiles yet. The nightly snapshot writes them to
      <code class="font-mono text-[14px]">analytics/&#123;uid&#125;</code>.
    </p>
  {:else}
    <div class="flex items-start gap-3">
      <div class="min-w-0 w-fit max-w-full max-h-[28rem] overflow-y-auto border border-neutral-200 rounded-md bg-white">
        <table class="border-separate border-spacing-0 font-mono text-[14px] tabular-nums">
          <thead>
            <tr>
              {#each [
                ['', 'text-left', undefined],
                ['User', 'text-left', undefined],
                ['Active', 'text-right', 'Calendar day in your local timezone'],
                ['Emailed', 'text-right', 'Last email sent from this dashboard'],
                ['Δ 1d', 'text-right', undefined],
              ] as [h, align, tip] (h)}
                <th
                  class="sticky top-0 z-10 px-2 py-1 {align} font-medium text-neutral-500 bg-neutral-50 border-b border-neutral-200"
                  title={tip}
                >
                  {#if h === ''}
                    <input
                      type="checkbox"
                      class="block"
                      checked={allChecked}
                      indeterminate={someChecked}
                      onchange={toggleAll}
                      aria-label="Select all users"
                    />
                  {:else}
                    {h}
                  {/if}
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each profiles as p (p.uid)}
              <tr
                class="cursor-pointer hover:bg-neutral-50 {selected?.uid === p.uid ? 'bg-blue-50 text-blue-900' : ''}"
                onclick={() => select(p)}
              >
                <td class="px-2 py-1 align-middle leading-none border-b border-neutral-100" onclick={(e) => e.stopPropagation()}>
                  <input class="block" type="checkbox" bind:group={checkedUids} value={p.uid} aria-label="Select {p.email}" />
                </td>
                <td class="px-2 py-1 border-b border-neutral-100">
                  <div class="max-w-64 truncate" title={p.email ?? p.uid}>{p.email ?? p.uid}</div>
                </td>
                <td class="px-2 py-1 whitespace-nowrap text-right border-b border-neutral-100" title={p.lastRefreshedAt}>{ago(p.lastRefreshedAt)}</td>
                <td
                  class="px-2 py-1 whitespace-nowrap text-right border-b border-neutral-100 {p.lastEmailedAt ? '' : 'text-neutral-400'}"
                  title={p.lastEmailedAt ? `${p.lastEmailedSubject ?? ''} ${p.lastEmailedAt}`.trim() : undefined}
                >{p.lastEmailedAt ? ago(p.lastEmailedAt) : '—'}</td>
                <td
                  class="px-2 py-1 text-right border-b border-neutral-100 {(p.taskCountChange ?? 0) > 0 ? 'text-emerald-600' : (p.taskCountChange ?? 0) < 0 ? 'text-red-600' : 'text-neutral-400'}"
                  title="Tasks changed since yesterday's snapshot"
                >{delta(p.taskCountChange)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      {#if selected}
      <aside class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-neutral-200 bg-white max-h-[28rem]">
        <div class="shrink-0 space-y-2 border-b border-neutral-200 px-3 py-2">
          <div class="flex items-center gap-1.5">
            <p class="text-[13px] leading-none"><span class="font-mono tabular-nums">{selected.taskCount}</span> tasks</p>
            <MetricInfo label="Profile details" panelClass="w-80">
              <dl class="space-y-1 font-mono text-[12px]">
                <div class="break-all"><dt class="inline text-neutral-400">uid</dt> <dd class="inline">{selected.uid}</dd></div>
                <div class="break-all"><dt class="inline text-neutral-400">email</dt> <dd class="inline">{selected.email ?? '(anonymous)'}</dd></div>
                <div class="break-all"><dt class="inline text-neutral-400">lastRefreshedAt</dt> <dd class="inline">{selected.lastRefreshedAt ?? 'never'}</dd></div>
                <div class="break-all"><dt class="inline text-neutral-400">lastEmailedAt</dt> <dd class="inline">{selected.lastEmailedAt ?? 'never'}{selected.lastEmailedSubject ? ` · ${selected.lastEmailedSubject}` : ''}</dd></div>
                <div><dt class="inline text-neutral-400">cohort</dt> <dd class="inline">{selected.cohort}</dd></div>
              </dl>
            </MetricInfo>
          </div>
          {#if taskSeriesLoading}
            <p class="text-[13px] text-neutral-400">Loading…</p>
          {:else if taskSeries.length > 0}
            <TrendChart series={taskSeries} ariaLabel="Daily task change for {selected.email ?? selected.uid}" />
          {/if}
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto">
          <div class="sticky top-0 z-10 flex items-baseline gap-1.5 border-b border-neutral-100 bg-white px-3 py-1.5">
            <h2 class="text-[13px] font-medium text-neutral-800">Errors</h2>
            {#if !logsLoading}
              <span class="text-[12px] tabular-nums text-neutral-400">{logs.length}</span>
            {/if}
          </div>
          {#if logsLoading}
            <p class="px-3 py-2 text-[13px] text-neutral-400">Loading…</p>
          {:else}
            {#each logs as log (log.id)}
              {@const content = (log.content ?? '').trim()}
              {@const title = logTitle(content, log.subject)}
              {@const meta = logMeta(log, title)}
              {@const open = expandedLogs[log.id] ?? false}
              <div class="border-b border-neutral-100">
                <button
                  type="button"
                  class="flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-neutral-50"
                  aria-expanded={open}
                  onclick={() => (expandedLogs[log.id] = !open)}
                >
                  <svg
                    class="mt-1 size-3 shrink-0 text-neutral-300 transition-transform {open ? 'rotate-90' : ''}"
                    viewBox="0 0 12 12"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M4.5 2.5 8 6l-3.5 3.5z" />
                  </svg>
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-[13px] leading-snug text-neutral-900">{title}</span>
                    {#if meta}
                      <span class="mt-0.5 block truncate text-[11px] leading-snug text-neutral-400">{meta}</span>
                    {/if}
                  </span>
                  <span class="shrink-0 pt-px text-[11px] tabular-nums text-neutral-400" title={log.utc}>{errorAgo(log.utc)}</span>
                </button>
                {#if open && content}
                  <pre class="px-3 pb-2 pl-8 whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-neutral-600">{content}</pre>
                {/if}
              </div>
            {/each}
          {/if}
        </div>
      </aside>
      {/if}
    </div>
    {#if recordingUid}
      <div class="space-y-1.5">
        <h2 class="text-[13px] font-medium text-neutral-800">First homepage</h2>
        <RecordingPlayer uid={recordingUid} />
      </div>
    {/if}
  {/if}
</section>
