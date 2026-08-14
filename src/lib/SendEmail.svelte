<script lang="ts">
  import { httpsCallable } from 'firebase/functions'
  import { functions } from '$lib/db/init.js'
  import { setFirestoreDoc } from '$lib/db/helpers.js'
  import BasePopup from '$lib/components/BasePopup.svelte'

  export type MailPerson = {
    uid: string
    email: string
    lastRefreshedAt: string | null
    lastEmailedAt?: string | null
    lastEmailedSubject?: string | null
  }

  let {
    people = [],
    checkedUids = $bindable([]),
    onEmailed,
  }: {
    people?: MailPerson[]
    checkedUids?: string[]
    onEmailed?: (rows: { uid: string; lastEmailedAt: string; lastEmailedSubject: string }[]) => void
  } = $props()

  let open = $state(false)
  let trigger: HTMLButtonElement | undefined

  const captureTrigger = (node: HTMLButtonElement) => {
    trigger = node
    return () => {
      if (trigger === node) trigger = undefined
    }
  }

  let subject = $state('')
  let content = $state('')
  let sending = $state(false)
  let error = $state<string | null>(null)
  let sentN = $state<number | null>(null)

  function uniqueEmails (list: (string | null | undefined)[]) {
    return [...new Set(list.filter((e): e is string => !!e))]
  }

  const checkedPeople = $derived(people.filter((p) => checkedUids.includes(p.uid)))
  const recipients = $derived(uniqueEmails(checkedPeople.map((p) => p.email)))
  const onePerson = $derived(checkedPeople.length === 1 ? checkedPeople[0] : undefined)

  function exit () {
    open = false
    queueMicrotask(() => trigger?.focus())
  }

  function removeRecipient (uid: string) {
    checkedUids = checkedUids.filter((id) => id !== uid)
  }

  async function send (e: SubmitEvent) {
    e.preventDefault()
    if (recipients.length === 0) return
    if (recipients.length > 1 && !confirm(`Send to ${recipients.length} people?`)) return
    sending = true
    error = null
    sentN = null
    try {
      const { data } = await httpsCallable<
        { toWho: string[]; subject: string; content: string },
        { sent: number }
      >(functions, 'sendEmail')({ toWho: recipients, subject, content })
      sentN = data.sent
      const at = new Date().toISOString()
      const byEmail: Record<string, MailPerson> = {}
      for (const p of people) byEmail[p.email.toLowerCase()] = p
      const rows = recipients.flatMap((email) => {
        const p = byEmail[email.toLowerCase()]
        return p ? [{ uid: p.uid, lastEmailedAt: at, lastEmailedSubject: subject }] : []
      })
      await Promise.all(
        rows.map((row) =>
          setFirestoreDoc(`/analytics/${row.uid}`, {
            lastEmailedAt: row.lastEmailedAt,
            lastEmailedSubject: row.lastEmailedSubject,
          })
        )
      )
      onEmailed?.(rows)
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    } finally {
      sending = false
    }
  }
</script>

<button
  {@attach captureTrigger}
  type="button"
  class="px-2.5 py-1 border border-neutral-200 rounded-md bg-white"
  aria-haspopup="dialog"
  aria-expanded={open}
  onclick={() => (open = true)}
>Send email</button>

{#if open}
  <BasePopup onExit={exit} labelledBy="send-email-title">
    <form class="w-[min(36rem,calc(100vw-3rem))] space-y-3 p-6" onsubmit={send}>
      <h1 id="send-email-title" class="text-lg font-semibold tracking-tight">Send email</h1>
      <p class="text-[13px] text-neutral-500">
        From <code class="font-mono">elton@actions.life</code>
      </p>

      <div class="flex items-start gap-2 border-b border-neutral-200 pb-2">
        <p class="w-8 shrink-0 pt-1 text-[13px] text-neutral-500">To</p>
        <div class="flex min-w-0 flex-1 flex-wrap content-start gap-1 max-h-40 overflow-y-auto">
          {#each checkedPeople as p (p.uid)}
            <span class="inline-flex max-w-full items-center gap-0.5 rounded-full border border-neutral-200 bg-neutral-50 py-0.5 pl-2 pr-0.5 font-mono text-[13px]">
              <span class="min-w-0 truncate" title={p.email}>{p.email}</span>
              <button
                type="button"
                class="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700"
                aria-label="Remove {p.email}"
                onclick={() => removeRecipient(p.uid)}
              >×</button>
            </span>
          {:else}
            <p class="pt-0.5 text-[14px] text-neutral-400">Check users in the list.</p>
          {/each}
        </div>
      </div>
      {#if onePerson?.lastEmailedAt}
        <p class="text-[13px] text-neutral-500">
          Last emailed {onePerson.lastEmailedAt.slice(0, 10)}{onePerson.lastEmailedSubject ? ` · ${onePerson.lastEmailedSubject}` : ''}
        </p>
      {/if}

      <label class="block space-y-0.5">
        <span class="text-[13px] text-neutral-500">Subject</span>
        <input
          class="w-full rounded-md border border-neutral-200 px-2 py-1 text-[14px]"
          required
          bind:value={subject}
        />
      </label>
      <label class="block space-y-0.5">
        <span class="text-[13px] text-neutral-500">Body</span>
        <textarea
          class="w-full min-h-32 rounded-md border border-neutral-200 px-2 py-1 text-[14px]"
          required
          bind:value={content}
        ></textarea>
      </label>
      <div class="flex items-center gap-3">
        <button
          type="submit"
          class="rounded-md border border-neutral-200 bg-white px-2.5 py-1 disabled:opacity-50"
          disabled={sending || recipients.length === 0}
        >{sending ? 'Sending…' : recipients.length <= 1 ? 'Send' : `Send to ${recipients.length}`}</button>
        {#if sentN != null}
          <p class="text-[13px] text-emerald-700">Sent to {sentN}</p>
        {/if}
        {#if error}
          <p class="text-[13px] text-red-600">{error}</p>
        {/if}
      </div>
    </form>
  </BasePopup>
{/if}
