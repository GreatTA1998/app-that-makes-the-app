<script lang="ts">
  import { onMount } from 'svelte'
  import { getStorage, ref, listAll, getMetadata } from 'firebase/storage'
  import { getFirestoreCollection } from '$lib/db/helpers.js'
  import RecordingPlayer from '$lib/RecordingPlayer.svelte'

  type Session = {
    uid: string
    updated: string
    size: number
    email: string | null
  }

  let sessions = $state.raw<Session[]>([])
  let loading = $state(true)
  let error = $state<string | null>(null)
  let selectedUid = $state('')

  onMount(load)

  async function load () {
    loading = true
    error = null
    try {
      const [listed, profiles] = await Promise.all([
        listAll(ref(getStorage(), 'rrweb')),
        getFirestoreCollection('/analytics') as Promise<{ uid: string; email?: string | null }[]>
      ])
      const emailByUid = Object.fromEntries(
        profiles.filter((p) => p.email).map((p) => [p.uid, p.email as string])
      )
      const rows = await Promise.all(listed.items.map(async (item) => {
        const meta = await getMetadata(item)
        const uid = item.name.replace(/\.json$/, '')
        return {
          uid,
          updated: meta.updated,
          size: meta.size,
          email: emailByUid[uid] ?? null
        }
      }))
      sessions = rows.sort((a, b) => b.updated.localeCompare(a.updated))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      loading = false
    }
  }

  function formatBytes (n: number) {
    if (n < 1024) return `${n} B`
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
    return `${(n / (1024 * 1024)).toFixed(1)} MB`
  }
</script>

<section class="space-y-2">
  <div class="flex items-center gap-3">
    <h1 class="text-lg font-semibold tracking-tight">Homepage recordings</h1>
    <button
      class="px-2.5 py-1 text-[15px] border border-neutral-200 rounded-md bg-white text-neutral-900 disabled:opacity-50"
      onclick={load}
      disabled={loading}
    >
      {loading ? 'Loading…' : 'Refresh'}
    </button>
    <span class="text-neutral-500">{sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}</span>
  </div>

  {#if loading && sessions.length === 0}
    <p class="text-[15px] text-neutral-500">Loading…</p>
  {:else if error}
    <p class="text-[15px] text-red-600">Failed to load: {error}</p>
  {:else if sessions.length === 0}
    <p class="text-[15px] text-neutral-500">No recordings yet.</p>
  {:else}
    <div class="grid gap-4 md:grid-cols-[280px_1fr]">
      <ul class="divide-y divide-neutral-200 border border-neutral-200 rounded-md bg-white max-h-[28rem] overflow-y-auto">
        {#each sessions as session (session.uid)}
          <li>
            <button
              onclick={() => selectedUid = session.uid}
              class={[
                'w-full px-3 py-2 text-left text-[15px]',
                selectedUid === session.uid && 'bg-neutral-100'
              ]}
            >
              <div class="truncate" title={session.email ?? session.uid}>
                {session.email ?? 'Did not sign up'}
              </div>
              <div class="text-neutral-500">
                {session.updated.slice(0, 19).replace('T', ' ')} · {formatBytes(session.size)}
              </div>
            </button>
          </li>
        {/each}
      </ul>
      <RecordingPlayer uid={selectedUid} />
    </div>
  {/if}
</section>
