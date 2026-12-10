<script lang="ts">
  import { onMount } from 'svelte'
  import { getFirestoreCollection } from '$lib/db/helpers.js'
  import MetricInfo from '$lib/MetricInfo.svelte'

  // One doc per month, written incrementally by the daily snapshot function.
  // Past months are frozen; only the current month still receives writes.
  type MonthDoc = {
    month: string // 'YYYY-MM'
    dailyActiveUids?: Record<string, Record<string, string>> // dateISO -> uid -> cohort
  }

  // Profile docs at analytics/{uid}, refreshed by the daily snapshot function.
  type Profile = {
    uid: string
    email: string | null
    cohort: string
  }

  type StackPoint = { date: string; y0: number; y1: number; count: number }

  let months = $state.raw<MonthDoc[]>([])
  let profiles = $state.raw<Profile[]>([])
  let loading = $state(true)
  let error = $state<string | null>(null)
  // Layer clicks scope to that day; legend clicks span all days (date: null).
  let selected = $state<{ cohort: string; date: string | null } | null>(null)
  let hoverDayIdx = $state<number | null>(null)
  // Horizontal window: scroller clips the fixed px/day cake; brush mirrors it.
  let scroller: HTMLDivElement | null = null
  let brushLeft = $state(0)
  let brushWidth = $state(1)
  let brushGrab = 0
  let brushDragging = false

  onMount(async () => {
    try {
      const [monthDocs, profileDocs] = await Promise.all([
        getFirestoreCollection('/analyticsMonthly'),
        getFirestoreCollection('/analytics'),
      ])
      months = (monthDocs as MonthDoc[]).sort((a, b) => a.month.localeCompare(b.month))
      // No email = anonymous account (or a stale pre-cleanup profile doc).
      profiles = (profileDocs as Profile[]).filter((p) => p.email)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      loading = false
    }
  })

  function toggleCohort (cohort: string, date: string | null = null) {
    selected =
      selected?.cohort === cohort && selected?.date === date ? null : { cohort, date }
  }

  function clearSelection () {
    selected = null
  }

  // Outside click / Esc dismiss the popover (layer/legend clicks still toggle).
  function onWindowKeydown (e: KeyboardEvent) {
    if (e.key === 'Escape' && selected) clearSelection()
  }

  function onWindowPointerDown (e: PointerEvent) {
    if (!selected) return
    const t = e.target
    if (!(t instanceof Element)) return
    if (t.closest('[data-dau-popover], [data-dau-layer], [data-dau-legend]')) return
    clearSelection()
  }

  const profilesByUid = $derived(new Map(profiles.map((p) => [p.uid, p])))

  // One entry per snapshotted day: who was active, stacked counts per cohort.
  const days = $derived(
    months
      .flatMap((m) => Object.entries(m.dailyActiveUids ?? {}))
      .map(([date, uids]) => {
        const counts: Record<string, number> = {}
        for (const cohort of Object.values(uids)) {
          counts[cohort] = (counts[cohort] ?? 0) + 1
        }
        return { date, uids, counts, dau: Object.keys(uids).length }
      })
      .sort((a, b) => a.date.localeCompare(b.date))
  )
  const cohorts = $derived(
    [...new Set(days.flatMap((d) => Object.values(d.uids)))].sort()
  )

  function mean (xs: number[]) {
    return xs.reduce((a, b) => a + b, 0) / xs.length
  }

  // YC growth is a rate on equal periods of one metric: this / last − 1.
  // For DAU the monthly number is average DAU (a rate), not a unique-user sum.
  const monthlyAvgDau = $derived.by(() => {
    const byMonth: Record<string, number[]> = {}
    for (const d of days) {
      const key = d.date.slice(0, 7)
      ;(byMonth[key] ??= []).push(d.dau)
    }
    return Object.keys(byMonth)
      .sort()
      .map((month) => ({
        month,
        avg: mean(byMonth[month]),
        days: byMonth[month].length,
      }))
  })
  const thisMonth = $derived(monthlyAvgDau.at(-1))
  const lastMonth = $derived(monthlyAvgDau.at(-2))
  const momDelta = $derived(
    thisMonth && lastMonth ? thisMonth.avg - lastMonth.avg : null
  )
  const momPct = $derived(
    thisMonth && lastMonth && lastMonth.avg > 0
      ? (thisMonth.avg / lastMonth.avg - 1) * 100
      : null
  )

  // Members come from the same dailyActiveUids maps the layers are drawn from,
  // so the panel always matches the chart.
  const cohortMembers = $derived.by(() => {
    if (!selected) return []
    const { cohort: selectedCohort, date: selectedDate } = selected
    const uids = days
      .filter((d) => !selectedDate || d.date === selectedDate)
      .flatMap((d) =>
        Object.entries(d.uids)
          .filter(([, cohort]) => cohort === selectedCohort)
          .map(([uid]) => uid)
      )
    return [...new Set(uids)]
      .map((uid) => ({ uid, email: profilesByUid.get(uid)?.email ?? uid }))
      .sort((a, b) => a.email.localeCompare(b.email))
  })

  // Curated categorical palette (Tailwind 500s): hues spread across the wheel
  // but at matched saturation/lightness, so segments read as one family
  // instead of raw HSL hue rotation.
  const palette = [
    '#6366f1', // indigo
    '#14b8a6', // teal
    '#f59e0b', // amber
    '#f43f5e', // rose
    '#0ea5e9', // sky
    '#10b981', // emerald
    '#a855f7', // purple
    '#f97316', // orange
  ]

  function cohortColor (cohort: string) {
    return palette[cohorts.indexOf(cohort) % palette.length]
  }

  // Plot height tracks the stack (not a fixed empty frame), so sparse days
  // still read as a cake rather than a thin ribbon in a tall box. Scale as if
  // DAU can reach ~10 so today's cake has headroom and a 10-high day still fits.
  const PLOT_MAX_H = 120
  const SCALE_DAU = 10
  // Fixed px-per-calendar-day: each month gets a comparable ~280–310px share.
  const PX_PER_DAY = 10
  const MS_PER_DAY = 86_400_000
  const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

  function dayOrdinal (iso: string) {
    const [y, m, d] = iso.split('-').map(Number)
    return Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY)
  }

  function monthStartOrd (iso: string) {
    const [y, m] = iso.split('-').map(Number)
    return dayOrdinal(`${y}-${String(m).padStart(2, '0')}-01`)
  }

  function monthEndOrd (iso: string) {
    const [y, m] = iso.split('-').map(Number)
    const nextM = m === 12 ? 1 : m + 1
    const nextY = m === 12 ? y + 1 : y
    return dayOrdinal(`${nextY}-${String(nextM).padStart(2, '0')}-01`) - 1
  }

  function addMonths (iso: string, delta: number) {
    const [y, m] = iso.split('-').map(Number)
    const idx = y * 12 + (m - 1) + delta
    const ny = Math.floor(idx / 12)
    const nm = (idx % 12) + 1
    return `${ny}-${String(nm).padStart(2, '0')}-01`
  }

  // Domain always spans ≥2 months so width↔time is readable (one label can't
  // establish scale). Start at first data month; end at last data day, but
  // never before the end of the month after the first — e.g. Jul data → Jul+Aug.
  const domainStart = $derived(days.length ? monthStartOrd(days[0].date) : 0)
  const domainEnd = $derived.by(() => {
    if (days.length === 0) return 0
    const dataEnd = dayOrdinal(days.at(-1)!.date)
    const twoMonthFloor = monthEndOrd(addMonths(days[0].date, 1))
    return Math.max(dataEnd, twoMonthFloor)
  })
  const spanDays = $derived(Math.max(1, domainEnd - domainStart + 1))
  const chartW = $derived(spanDays * PX_PER_DAY)
  const maxDau = $derived(Math.max(1, ...days.map((d) => d.dau)))
  const scaleDau = $derived(Math.max(maxDau, SCALE_DAU))
  const pxPerUser = $derived(Math.min(10, Math.max(8, PLOT_MAX_H / scaleDau)))
  const chartH = $derived(Math.max(48, Math.round(scaleDau * pxPerUser)))

  // Left edge of a calendar day's slot; center = left + PX_PER_DAY/2.
  function xLeft (ord: number) {
    return (ord - domainStart) * PX_PER_DAY
  }

  function xCenter (ord: number) {
    return xLeft(ord) + PX_PER_DAY / 2
  }

  function xAt (i: number) {
    return xCenter(dayOrdinal(days[i].date))
  }

  function yAt (users: number) {
    return chartH - users * pxPerUser
  }

  // One label per month in the domain, left-aligned at that month's start.
  const monthTicks = $derived.by(() => {
    if (days.length === 0) return [] as { key: string; label: string; x: number; boundaryX: number | null }[]
    // Walk calendar months from domainStart → domainEnd (not just data months).
    const startIso = (() => {
      const d = new Date(domainStart * MS_PER_DAY)
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
    })()
    const endIso = (() => {
      const d = new Date(domainEnd * MS_PER_DAY)
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
    })()
    const [fy, fm] = startIso.split('-').map(Number)
    const [ly, lm] = endIso.split('-').map(Number)
    const multiYear = fy !== ly
    const ticks: { key: string; label: string; x: number; boundaryX: number | null }[] = []
    let y = fy
    let m = fm
    while (y < ly || (y === ly && m <= lm)) {
      const iso = `${y}-${String(m).padStart(2, '0')}-01`
      const monthStart = dayOrdinal(iso)
      const x = xLeft(monthStart)
      const label = multiYear
        ? `${MONTH_SHORT[m - 1]} ’${String(y).slice(2)}`
        : MONTH_SHORT[m - 1]
      const boundaryX =
        monthStart > domainStart && monthStart <= domainEnd ? xLeft(monthStart) : null
      ticks.push({ key: iso.slice(0, 7), label, x, boundaryX })
      if (m === 12) {
        m = 1
        y += 1
      } else {
        m += 1
      }
    }
    return ticks
  })

  // Per-cohort stacked bands as day-wide steps on the calendar scale.
  // Each sample owns one PX_PER_DAY slot; consecutive days abut into a cake.
  const layers = $derived.by(() => {
    const stacks: Record<string, StackPoint[]> = Object.fromEntries(
      cohorts.map((c) => [c, [] as StackPoint[]])
    )
    for (const d of days) {
      let y0 = 0
      for (const cohort of cohorts) {
        const count = d.counts[cohort] ?? 0
        const y1 = y0 + count
        stacks[cohort].push({ date: d.date, y0, y1, count })
        y0 = y1
      }
    }
    return cohorts.map((cohort) => {
      const points = stacks[cohort]
      const coords: string[] = []
      for (const p of points) {
        const left = xLeft(dayOrdinal(p.date))
        const right = left + PX_PER_DAY
        coords.push(`${left},${yAt(p.y1)}`, `${right},${yAt(p.y1)}`)
      }
      for (let i = points.length - 1; i >= 0; i--) {
        const p = points[i]
        const left = xLeft(dayOrdinal(p.date))
        const right = left + PX_PER_DAY
        coords.push(`${right},${yAt(p.y0)}`, `${left},${yAt(p.y0)}`)
      }
      const path =
        coords.length === 0
          ? ''
          : `M${coords[0]} ${coords.slice(1).map((c) => `L${c}`).join(' ')} Z`
      return {
        cohort,
        points,
        path,
        hasArea: points.some((p) => p.count > 0),
      }
    })
  })

  // Nearest sample day by calendar x (not array-index fraction).
  function dayIndexFromClientX (svg: SVGSVGElement, clientX: number) {
    const rect = svg.getBoundingClientRect()
    const x = ((clientX - rect.left) / rect.width) * chartW
    if (days.length <= 1) return 0
    let best = 0
    let bestDist = Infinity
    for (let i = 0; i < days.length; i++) {
      const dist = Math.abs(xAt(i) - x)
      if (dist < bestDist) {
        bestDist = dist
        best = i
      }
    }
    return best
  }

  function onLayerPointer (e: { clientX: number; currentTarget: EventTarget | null }, cohort: string, select: boolean) {
    const svg = (e.currentTarget as SVGElement | null)?.ownerSVGElement
    if (!svg) return
    const idx = dayIndexFromClientX(svg, e.clientX)
    hoverDayIdx = idx
    if (select) toggleCohort(cohort, days[idx]?.date ?? null)
  }

  function onChartLeave () {
    hoverDayIdx = null
  }

  const hoverDay = $derived(hoverDayIdx !== null ? days[hoverDayIdx] : null)

  function isoFromOrd (ord: number) {
    return new Date(ord * MS_PER_DAY).toISOString().slice(0, 10)
  }

  function shortDate (iso: string) {
    const [y, m, d] = iso.split('-').map(Number)
    return `${MONTH_SHORT[m - 1]} ${d}`
  }

  function syncBrush () {
    const el = scroller
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    const width = el.scrollWidth > 0 ? el.clientWidth / el.scrollWidth : 1
    brushWidth = Math.min(1, width)
    brushLeft = max > 0 ? (el.scrollLeft / max) * (1 - brushWidth) : 0
  }

  function setScrollFromBrushLeft (left: number) {
    const el = scroller
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    const maxLeft = Math.max(0, 1 - brushWidth)
    const clamped = Math.min(maxLeft, Math.max(0, left))
    el.scrollLeft = maxLeft > 0 ? (clamped / maxLeft) * max : 0
    syncBrush()
  }

  // Attach the scrollport: resize → brush sync; chartW change → jump to latest.
  // scrollLeft assignment fires `scroll`, which keeps brush state in sync via onscroll.
  function chartWindow (node: HTMLDivElement) {
    scroller = node
    const ro = new ResizeObserver(() => syncBrush())
    ro.observe(node)
    $effect(() => {
      chartW
      node.scrollLeft = node.scrollWidth
    })
    return () => {
      ro.disconnect()
      if (scroller === node) scroller = null
    }
  }

  function onBrushPointerDown (e: PointerEvent) {
    const track = e.currentTarget as HTMLElement
    track.setPointerCapture(e.pointerId)
    const rect = track.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width
    if (x < brushLeft || x > brushLeft + brushWidth) {
      setScrollFromBrushLeft(x - brushWidth / 2)
    }
    brushGrab = x - brushLeft
    brushDragging = true
  }

  function onBrushPointerMove (e: PointerEvent) {
    if (!brushDragging) return
    const track = e.currentTarget as HTMLElement
    const rect = track.getBoundingClientRect()
    setScrollFromBrushLeft((e.clientX - rect.left) / rect.width - brushGrab)
  }

  function onBrushPointerUp () {
    brushDragging = false
  }

  const rangeLabel = $derived(
    days.length === 0
      ? ''
      : `${shortDate(days[0].date)} → ${shortDate(days.at(-1)!.date)}`
  )
  // brushLeft/Width are the reactive stand-in for scrollLeft (DOM scroll isn't tracked).
  const windowLabel = $derived.by(() => {
    if (days.length === 0) return ''
    const startOrd = domainStart + Math.floor(brushLeft * spanDays)
    const endOrd = domainStart + Math.min(spanDays - 1, Math.ceil((brushLeft + brushWidth) * spanDays) - 1)
    return `${shortDate(isoFromOrd(startOrd))} – ${shortDate(isoFromOrd(endOrd))}`
  })

  // Absolute popover glued to the selected day (scrolls with the cake); clamped to chart edges.
  const POPOVER_W = 228
  const popoverLeft = $derived.by(() => {
    if (!selected || days.length === 0) return 0
    let anchor = chartW / 2
    if (selected.date) {
      const i = days.findIndex((d) => d.date === selected!.date)
      if (i >= 0) anchor = xAt(i)
    } else {
      for (let i = days.length - 1; i >= 0; i--) {
        if ((days[i].counts[selected.cohort] ?? 0) > 0) {
          anchor = xAt(i)
          break
        }
      }
    }
    return Math.min(Math.max(0, chartW - POPOVER_W), Math.max(0, anchor - POPOVER_W / 2))
  })
</script>

<svelte:window onkeydown={onWindowKeydown} onpointerdown={onWindowPointerDown} />

<section class="space-y-1">
  <h2 class="font-medium text-neutral-700">Daily active users</h2>

  {#if loading}
    <p class="text-[15px] text-neutral-500">Loading…</p>
  {:else if error}
    <p class="text-[15px] text-red-600">Failed to load: {error}</p>
  {:else if days.length === 0}
    <p class="text-[15px] text-neutral-500">
      No daily cohort data yet — it appears after the next nightly snapshot run.
    </p>
  {:else}
    {#if thisMonth}
      <div class="flex items-end gap-3">
        <div class="flex items-start gap-1.5 leading-none">
          <span class="text-4xl font-semibold tabular-nums tracking-tight">{thisMonth.avg.toFixed(1)}</span>
          <span class="pt-1.5">
            <MetricInfo>
              <p>
                Average DAU for {thisMonth.month} ({thisMonth.days} days, UTC). A user is active if they
                refreshed an Auth token that UTC day. Chart layers are signup cohort (month).
              </p>
              <p class="mt-1">
                avg DAU MoM is this month's average vs last month's average: (this / last) − 1. This
                month is partial until it closes.
              </p>
              <p class="mt-1">Nightly snapshot closes the previous UTC day.</p>
            </MetricInfo>
          </span>
        </div>
        {#if momDelta !== null}
          <span class="pb-0.5 text-[12px] font-mono">
            <span class={momDelta >= 0 ? 'text-green-700/80' : 'text-red-600/80'}>
              {momDelta >= 0 ? '+' : ''}{momDelta.toFixed(1)}{#if momPct !== null}
                ({momPct >= 0 ? '+' : ''}{momPct.toFixed(1)}%){/if}
            </span>
          </span>
        {:else}
          <span class="pb-0.5 text-[12px] font-mono text-neutral-400">— (—%)</span>
        {/if}
      </div>
    {/if}

    <div class="min-w-0 space-y-2.5 pt-1">
      <div class="overflow-hidden rounded-md border border-neutral-200">
        <div
          {@attach chartWindow}
          class="overflow-x-auto"
          onscroll={syncBrush}
        >
          <div class="relative w-fit">
            <svg
              width={chartW}
              height={chartH}
              viewBox="0 0 {chartW} {chartH}"
              class="block border-b border-neutral-200 bg-neutral-50"
              role="img"
              aria-label="Daily active users by signup cohort"
              onpointerleave={onChartLeave}
            >
              <rect
                x="0"
                y="0"
                width={chartW}
                height={chartH}
                class="pointer-events-none fill-neutral-50"
              />
              {#each layers as layer (layer.cohort)}
                {#if layer.hasArea}
                  <path
                    d={layer.path}
                    fill={cohortColor(layer.cohort)}
                    data-dau-layer
                    class="cursor-pointer outline-none transition-opacity {selected && selected.cohort !== layer.cohort
                      ? 'opacity-30'
                      : 'opacity-90 hover:opacity-100'}"
                    role="button"
                    tabindex="0"
                    aria-label="Cohort {layer.cohort}"
                    aria-pressed={selected?.cohort === layer.cohort}
                    onpointermove={(e) => onLayerPointer(e, layer.cohort, false)}
                    onclick={(e) => onLayerPointer(e, layer.cohort, true)}
                    onkeydown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        toggleCohort(layer.cohort)
                      }
                    }}
                  >
                    <title>
                      {#if hoverDay}
                        {hoverDay.date} · cohort {layer.cohort}: {hoverDay.counts[layer.cohort] ?? 0} active
                      {:else}
                        cohort {layer.cohort}
                      {/if}
                    </title>
                  </path>
                {/if}
              {/each}
              {#each monthTicks as tick (tick.key)}
                {#if tick.boundaryX !== null}
                  <line
                    x1={tick.boundaryX}
                    x2={tick.boundaryX}
                    y1={0}
                    y2={chartH}
                    stroke="currentColor"
                    class="pointer-events-none text-neutral-200"
                    stroke-width="1"
                  />
                {/if}
              {/each}
              {#if hoverDayIdx !== null && days.length > 1}
                <line
                  x1={xAt(hoverDayIdx)}
                  x2={xAt(hoverDayIdx)}
                  y1={0}
                  y2={chartH}
                  stroke="currentColor"
                  class="pointer-events-none text-neutral-400"
                  stroke-width="1"
                  stroke-dasharray="2 3"
                />
              {/if}
            </svg>
            {#if hoverDay && !selected}
              <div
                class="pointer-events-none absolute top-1 z-10 rounded border border-neutral-200 bg-white/95 px-1.5 py-0.5 font-mono text-[11px] text-neutral-600 shadow-sm"
                style:left="{Math.min(chartW - 120, Math.max(0, (hoverDayIdx !== null ? xAt(hoverDayIdx) : 0) - 40))}px"
              >
                {hoverDay.date} · {hoverDay.dau} active
              </div>
            {/if}
            {#if selected}
              <div
                data-dau-popover
                class="absolute top-2 z-20 max-h-40 w-[228px] space-y-1 overflow-y-auto rounded-md border border-neutral-200 bg-white/95 p-2 shadow-sm"
                style:left="{popoverLeft}px"
                role="dialog"
                aria-label="Active users for selected cohort"
              >
                <div class="flex items-start gap-2 text-[13px]">
                  <span
                    class="mt-0.5 inline-block h-3 w-3 shrink-0 rounded-sm"
                    style:background={cohortColor(selected.cohort)}
                  ></span>
                  <span class="min-w-0 flex-1 text-neutral-500">
                    {cohortMembers.length} active{selected.date ? ` on ${selected.date}` : ''}
                  </span>
                  <button
                    type="button"
                    class="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[11px] leading-none text-neutral-400 hover:text-neutral-700"
                    aria-label="Close"
                    onclick={clearSelection}
                  >
                    ✕
                  </button>
                </div>
                {#if cohortMembers.length === 0}
                  <p class="text-[13px] text-neutral-500">No active users from this cohort.</p>
                {:else}
                  <ul class="font-mono text-[13px] text-neutral-700">
                    {#each cohortMembers as member (member.uid)}
                      <li class="truncate" title={member.email}>{member.email}</li>
                    {/each}
                  </ul>
                {/if}
              </div>
            {/if}
            <div class="relative h-4 w-full" style:width="{chartW}px" aria-hidden="true">
              {#each monthTicks as tick (tick.key)}
                <span
                  class="absolute top-0.5 translate-x-0 pl-0.5 font-mono text-[11px] text-neutral-400"
                  style:left="{tick.x}px"
                >
                  {tick.label}
                </span>
              {/each}
            </div>
          </div>
        </div>

        <div class="border-t border-neutral-100 bg-neutral-50 px-3 pb-3 pt-2">
          <div class="mb-1 flex justify-between font-mono text-[11px] text-neutral-500">
            <span>Range · {rangeLabel}</span>
            <span>Window: {windowLabel}</span>
          </div>
          <div
            class="relative h-9 cursor-ew-resize overflow-hidden rounded border border-neutral-200 bg-white select-none"
            role="slider"
            tabindex="0"
            aria-label="Visible date range"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(brushLeft * 100)}
            onpointerdown={onBrushPointerDown}
            onpointermove={onBrushPointerMove}
            onpointerup={onBrushPointerUp}
            onpointercancel={onBrushPointerUp}
          >
            <svg
              class="pointer-events-none block h-full w-full"
              viewBox="0 0 {chartW} {chartH}"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {#each layers as layer (layer.cohort)}
                {#if layer.hasArea}
                  <path d={layer.path} fill={cohortColor(layer.cohort)} opacity="0.55" />
                {/if}
              {/each}
            </svg>
            <div
              class="pointer-events-none absolute inset-y-0 rounded-sm border-[1.5px] border-indigo-500 bg-indigo-500/10"
              style:left="{brushLeft * 100}%"
              style:width="{brushWidth * 100}%"
            ></div>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap gap-1.5 text-[13px]">
        {#each cohorts as cohort (cohort)}
          <button
            type="button"
            data-dau-legend
            class="inline-flex cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5
              {selected?.cohort === cohort
                ? 'border-neutral-400 bg-neutral-100'
                : 'border-transparent hover:bg-neutral-50'}"
            aria-pressed={selected?.cohort === cohort}
            onclick={() => toggleCohort(cohort)}
          >
            <span class="inline-block h-3 w-3 rounded-sm" style:background={cohortColor(cohort)}></span>
            {cohort}
          </button>
        {/each}
      </div>
    </div>
  {/if}
</section>
