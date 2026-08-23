<script lang="ts">
  import { DateTime } from 'luxon'
  import RecordingPlayer from '$lib/RecordingPlayer.svelte'

  type Visitor = {
    uid: string
    email: string | null
    hasRecording: boolean
    createdAt?: string
  }

  let {
    date,
    total,
    converted,
    visitors,
    loading,
    error = null,
    openKey = 0,
    onclose
  }: {
    date: string
    total: number
    converted: number
    visitors: Visitor[]
    loading: boolean
    error?: string | null
    openKey?: number
    onclose: () => void
  } = $props()

  let selectedUid = $state('')

  const activeUid = $derived(
    visitors.some((v) => v.uid === selectedUid)
      ? selectedUid
      : (visitors.find((v) => v.hasRecording)?.uid ?? visitors[0]?.uid ?? '')
  )
  const selected = $derived(visitors.find((v) => v.uid === activeUid))
  const rate = $derived(total === 0 ? '0.0%' : `${((converted / total) * 100).toFixed(1)}%`)

  // Attachments re-run when openKey changes, so each table click can call
  // showModal() even if the dialog element was left in the document closed.
  function dialogStage (key: number) {
    return (node: HTMLDialogElement) => {
      if (key > 0 && !node.open) {
        try {
          node.showModal()
        } catch {
          // already open, or not in the document
        }
      }
      return () => {
        if (node.open) node.close()
      }
    }
  }

  function onBackdropClick (e: MouseEvent) {
    const el = e.currentTarget as HTMLDialogElement
    const r = el.getBoundingClientRect()
    const inside =
      e.clientX >= r.left && e.clientX <= r.right &&
      e.clientY >= r.top && e.clientY <= r.bottom
    if (!inside) el.close()
  }

  function closeDialog (e: MouseEvent) {
    (e.currentTarget.closest('dialog') as HTMLDialogElement | null)?.close()
  }
</script>

{#snippet signupMark(signedUp: boolean)}
  <span class="inline-flex size-5 items-center justify-center text-emerald-600" title={signedUp ? 'Signed up' : undefined}>
    {#if signedUp}
      <svg class="size-5" viewBox="0 0 20 20" fill="none">
        <circle cx="10" cy="10" r="10" fill="currentColor" opacity="0.15" />
        <path
          d="M6 10.2l2.6 2.6L14.2 7.2"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    {/if}
  </span>
{/snippet}

{#snippet recordingMark(hasRecording: boolean)}
  <span
    class={['inline-flex size-5 items-center justify-center', hasRecording ? 'text-neutral-800' : 'text-neutral-300']}
    aria-label={hasRecording ? 'Recording' : 'No recording'}
    title={hasRecording ? 'Recording' : 'No recording'}
  >
    <svg class="size-5" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="2.5" y="4.5" width="15" height="11" rx="2" stroke="currentColor" stroke-width="1.5" />
      <path d="M8.25 7.75v4.5L13 10z" fill="currentColor" />
    </svg>
  </span>
{/snippet}

<dialog
  {@attach dialogStage(openKey)}
  class="fixed inset-0 m-auto w-[min(96vw,1100px)] max-h-[90vh] rounded-lg border border-neutral-200 bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-black/40"
  {onclose}
  onclick={onBackdropClick}
>
  <div class="flex max-h-[90vh] flex-col gap-4 p-5">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h2 class="text-lg font-semibold tracking-tight">First visit sign-up rate</h2>
          <p class="text-lg font-semibold tabular-nums tracking-tight text-neutral-900">{rate}</p>
        </div>
        <p class="text-[15px] text-neutral-500">{converted} of {total} signed up · {date}</p>
      </div>
      <button
        type="button"
        class="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100"
        aria-label="Close"
        onclick={closeDialog}
      >
        <svg class="size-4" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
      </button>
    </div>

    {#if loading}
      <p class="text-[15px] text-neutral-500">Loading visitors…</p>
    {:else if error}
      <p class="text-[15px] text-red-600">Failed to load: {error}</p>
    {:else if visitors.length === 0}
      <p class="text-[15px] text-neutral-500">No visitors recorded for this day.</p>
    {:else}
      <div class="grid min-h-0 flex-1 gap-4 md:grid-cols-[minmax(16rem,20rem)_1fr]">
        <ul class="max-h-[min(28rem,60vh)] divide-y divide-neutral-200 overflow-y-auto rounded-md border border-neutral-200 bg-white">
          {#each visitors as visitor (visitor.uid)}
            <li>
              <button
                type="button"
                onclick={() => selectedUid = visitor.uid}
                class={[
                  'flex w-full items-center gap-3 border-l-2 px-3 py-2 text-left',
                  activeUid === visitor.uid
                    ? 'border-neutral-900 bg-neutral-100'
                    : 'border-transparent'
                ]}
              >
                <div class="min-w-0 flex-1">
                  <div class="text-[15px] text-neutral-900" title={visitor.createdAt}>
                    {visitor.createdAt && DateTime.fromISO(visitor.createdAt).toRelative({ style: 'short' })}
                  </div>
                  {#if visitor.email}
                    <div class="truncate text-[13px] text-neutral-500" title={visitor.email}>
                      {visitor.email}
                    </div>
                  {/if}
                </div>
                <div class="flex shrink-0 items-center gap-1.5">
                  {@render signupMark(!!visitor.email)}
                  {@render recordingMark(visitor.hasRecording)}
                </div>
              </button>
            </li>
          {/each}
        </ul>
        <RecordingPlayer uid={selected?.hasRecording ? activeUid : ''} />
      </div>
    {/if}
  </div>
</dialog>
