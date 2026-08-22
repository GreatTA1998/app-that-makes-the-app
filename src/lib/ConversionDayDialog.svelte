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
    onclose
  }: {
    date: string
    total: number
    converted: number
    visitors: Visitor[]
    loading: boolean
    error?: string | null
    onclose: () => void
  } = $props()

  let selectedUid = $state('')

  const activeUid = $derived(
    visitors.some((v) => v.uid === selectedUid)
      ? selectedUid
      : (visitors.find((v) => v.hasRecording)?.uid ?? visitors[0]?.uid ?? '')
  )
  const selected = $derived(visitors.find((v) => v.uid === activeUid))

  function dialogStage (node: HTMLDialogElement) {
    node.showModal()
    return () => {
      if (node.open) node.close()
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
</script>

<dialog
  {@attach dialogStage}
  class="w-[min(96vw,1100px)] max-h-[90vh] rounded-lg border border-neutral-200 bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-black/40"
  {onclose}
  onclick={onBackdropClick}
>
  <div class="flex max-h-[90vh] flex-col gap-3 p-4">
    <div class="flex items-start justify-between gap-3">
      <div>
        <h2 class="text-lg font-semibold tracking-tight">{date}</h2>
        <p class="text-[15px] text-neutral-500">
          {total} {total === 1 ? 'visit' : 'visits'} · {converted}
          {converted === 1 ? 'sign-up' : 'sign-ups'}
        </p>
      </div>
      <button
        type="button"
        class="px-2.5 py-1 text-[15px] border border-neutral-200 rounded-md bg-white"
        onclick={(e) => (e.currentTarget.closest('dialog') as HTMLDialogElement | null)?.close()}
      >
        Close
      </button>
    </div>

    {#if loading}
      <p class="text-[15px] text-neutral-500">Loading visitors…</p>
    {:else if error}
      <p class="text-[15px] text-red-600">Failed to load: {error}</p>
    {:else if visitors.length === 0}
      <p class="text-[15px] text-neutral-500">No visitors recorded for this day.</p>
    {:else}
      <div class="grid min-h-0 flex-1 gap-4 md:grid-cols-[280px_1fr]">
        <ul class="max-h-[min(28rem,60vh)] divide-y divide-neutral-200 overflow-y-auto rounded-md border border-neutral-200 bg-white">
          {#each visitors as visitor (visitor.uid)}
            <li>
              <button
                type="button"
                onclick={() => selectedUid = visitor.uid}
                class={[
                  'w-full px-3 py-2 text-left text-[15px]',
                  activeUid === visitor.uid && 'bg-neutral-100'
                ]}
              >
                <div class="truncate" title={visitor.email ?? visitor.uid}>
                  {visitor.email ?? 'Did not sign up'}
                </div>
                <div class="text-neutral-500" title={visitor.createdAt}>
                  {visitor.createdAt && DateTime.fromISO(visitor.createdAt).toRelative({ style: 'short' })} · {visitor.hasRecording ? 'Recording' : 'No Recording'}
                </div>
              </button>
            </li>
          {/each}
        </ul>
        {#if selected?.hasRecording}
          {#key activeUid}
            <RecordingPlayer uid={activeUid} />
          {/key}
        {:else}
          <p class="self-center text-[15px] text-neutral-500">No Recording</p>
        {/if}
      </div>
    {/if}
  </div>
</dialog>
