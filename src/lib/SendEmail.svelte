<script lang="ts">
  import { httpsCallable } from 'firebase/functions'
  import { functions } from '$lib/db/init.js'
  import { setFirestoreDoc } from '$lib/db/helpers.js'

  type Person = { uid: string; email: string; lastEmailedAt?: string | null; lastEmailedSubject?: string | null }

  let {
    people = [],
    checkedUids = $bindable([]),
    onEmailed,
  }: {
    people?: Person[]
    checkedUids?: string[]
    onEmailed?: (rows: { uid: string; lastEmailedAt: string; lastEmailedSubject: string }[]) => void
  } = $props()

  type Attach = { file: File; url: string }

  let dialog: HTMLDialogElement | undefined
  const FROM_NAME = 'Elton Lin'
  let subject = $state('')
  let content = $state('')
  let attachments = $state<Attach[]>([])
  let reviewing = $state(false)
  let sending = $state(false)
  let attaching = $state(false)
  let dropOver = $state(false)
  let error = $state<string | null>(null)

  const chosen = $derived(people.filter((p) => checkedUids.includes(p.uid)))
  const btn = 'cursor-pointer rounded-md border border-neutral-200 bg-white px-2.5 py-1 disabled:opacity-50'
  const MAX_ATTACH = 6 * 1024 * 1024

  const attachBytes = $derived(attachments.reduce((n, a) => n + a.file.size, 0))
  const overLimit = $derived(attachBytes > MAX_ATTACH)
  const notes = $derived.by(() => {
    const out: string[] = []
    const big = attachments.filter((a) => a.file.size > 1024 * 1024)
    if (big.length === 1) out.push(`${big[0].file.name} is ${fmtSize(big[0].file.size)} — fine to send, slower on phones.`)
    else if (big.length > 1) out.push(`${big.length} files over 1 MB — fine to send, slower on phones.`)
    if (attachments.some((a) => a.file.type.startsWith('video/'))) {
      out.push('Video won’t play in the inbox; they download it.')
    }
    if (attachments.some((a) => a.file.type.startsWith('image/'))) {
      out.push('Photos are attached (paperclip), not shown in the body.')
    }
    return out
  })

  function fmtSize (bytes: number) {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) {
      const kb = bytes / 1024
      return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  function acceptFiles (list: FileList | File[]) {
    return [...list].filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'))
  }

  function addFiles (e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const files = acceptFiles(input.files ?? [])
    input.value = ''
    void addEmailFiles(files)
  }

  function onAttachDragOver (e: DragEvent) {
    if (![...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file')) return
    e.preventDefault()
    dropOver = true
  }

  function onAttachDragLeave (e: DragEvent) {
    const el = e.currentTarget as HTMLElement
    if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return
    dropOver = false
  }

  function onAttachDrop (e: DragEvent) {
    e.preventDefault()
    dropOver = false
    void addEmailFiles(acceptFiles(e.dataTransfer?.files ?? []))
  }

  async function addEmailFiles (files: File[]) {
    if (files.length === 0 || attaching) return
    attaching = true
    try {
      const next = await Promise.all(files.map(async (file) => {
        const out = await toEmailFile(file)
        return { file: out, url: URL.createObjectURL(out) }
      }))
      attachments = [...attachments, ...next]
    } finally {
      attaching = false
    }
  }

  async function toEmailFile (file: File) {
    if (!file.type.startsWith('image/')) return file
    try {
      const bitmap = await createImageBitmap(file)
      const max = 1600
      const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
      const w = Math.max(1, Math.round(bitmap.width * scale))
      const h = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) return file
      ctx.drawImage(bitmap, 0, 0, w, h)
      bitmap.close()
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
      if (!blob) return file
      const base = file.name.replace(/\.[^.]+$/, '') || 'image'
      return new File([blob], `${base}.jpg`, { type: 'image/jpeg' })
    } catch {
      return file
    }
  }

  function removeAttach (i: number) {
    URL.revokeObjectURL(attachments[i].url)
    attachments = attachments.filter((_, j) => j !== i)
  }

  function clearAttaches () {
    for (const a of attachments) URL.revokeObjectURL(a.url)
    attachments = []
  }

  function fileToB64 (file: File) {
    return new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => {
        const s = String(r.result)
        resolve(s.includes(',') ? s.slice(s.indexOf(',') + 1) : s)
      }
      r.onerror = () => reject(r.error)
      r.readAsDataURL(file)
    })
  }

  function open () {
    reviewing = false
    error = null
    dialog?.showModal()
  }

  function oncancel (e: Event) {
    if (sending) e.preventDefault()
    else if (reviewing) {
      e.preventDefault()
      reviewing = false
      error = null
    }
  }

  function review (e: SubmitEvent) {
    e.preventDefault()
    if (chosen.length === 0 || overLimit || attaching) return
    error = null
    reviewing = true
  }

  async function send () {
    if (chosen.length === 0 || sending || overLimit) return
    sending = true
    error = null
    try {
      const total = attachments.reduce((n, a) => n + a.file.size, 0)
      if (total > MAX_ATTACH) {
        error = 'Attachments are too large (keep under 6MB total)'
        return
      }
      const emails = chosen.map((p) => p.email)
      const files = await Promise.all(attachments.map(async (a) => ({
        name: a.file.name,
        type: a.file.type || 'application/octet-stream',
        content: await fileToB64(a.file),
      })))
      await httpsCallable(functions, 'sendEmail', { timeout: 120_000 })({
        toWho: emails,
        fromName: FROM_NAME,
        subject,
        content,
        attachments: files,
      })
      const at = new Date().toISOString()
      const rows = chosen.map((p) => ({ uid: p.uid, lastEmailedAt: at, lastEmailedSubject: subject }))
      await Promise.all(rows.map((row) => setFirestoreDoc(`/analytics/${row.uid}`, row)))
      onEmailed?.(rows)
      reviewing = false
      clearAttaches()
      dialog?.close()
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    } finally {
      sending = false
    }
  }
</script>

{#snippet attachNotes()}
  {#if attachments.length > 0}
    <p class="text-[12px] tabular-nums {overLimit ? 'text-red-600' : 'text-neutral-400'}">
      {fmtSize(attachBytes)} / 6 MB
      {#if overLimit} — too large to send{/if}
    </p>
  {/if}
  {#each notes as note (note)}
    <p class="text-[12px] text-neutral-500">{note}</p>
  {/each}
{/snippet}

<button
  type="button"
  class="inline-flex cursor-pointer items-center justify-center rounded p-0.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
  aria-label="Send email"
  title="Send email"
  onclick={open}
>
  <svg class="size-4" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="2.5" y="3" width="11" height="10" rx="1.25" stroke="currentColor" stroke-width="1.25" />
    <path d="M2.5 4.75 8 9.25l5.5-4.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
</button>

<dialog
  bind:this={dialog}
  class="mail"
  {oncancel}
  onclick={(e) => { if (e.target === dialog && !sending) reviewing ? (reviewing = false) : dialog?.close() }}
>
  <div class="w-[min(36rem,calc(100vw-3rem))] space-y-3 p-6">
  {#if reviewing}
    <h1 class="text-lg font-semibold tracking-tight">Looks like this to them</h1>
    <div class="overflow-hidden rounded-md border border-neutral-200 text-[13px]">
      <div class="space-y-1 border-b border-neutral-200 px-3 py-2">
        <p><span class="text-neutral-500">From</span> {FROM_NAME} <span class="font-mono">&lt;elton@actions.life&gt;</span></p>
        <div class="flex max-h-40 flex-wrap items-start gap-1 overflow-y-auto">
          <span class="pt-0.5 text-neutral-500">To</span>
          {#each chosen as p (p.uid)}
            <span class="inline-flex max-w-full truncate rounded-full border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono">{p.email}</span>
          {/each}
        </div>
        <p><span class="text-neutral-500">Subject</span> {subject}</p>
      </div>
      <div class="max-h-72 space-y-2 overflow-y-auto px-3 py-3">
        <pre class="whitespace-pre-wrap break-words font-sans text-[14px]">{content}</pre>
        {#each attachments as a (a.url)}
          <div class="flex items-center gap-2 text-[13px] text-neutral-500">
            {#if a.file.type.startsWith('image/')}
              <img src={a.url} alt="" class="size-10 rounded object-cover" />
            {/if}
            <span class="min-w-0 truncate">{a.file.name} (attached)</span>
          </div>
        {/each}
      </div>
    </div>
    <div class="flex items-center gap-3">
      <button type="button" class={btn} disabled={sending} onclick={() => (reviewing = false)}>Back</button>
      <button type="button" class={btn} disabled={sending || overLimit} onclick={send}>
        {sending ? 'Sending…' : chosen.length <= 1 ? 'Send' : `Send to ${chosen.length}`}
      </button>
      {#if error}<p class="text-[13px] text-red-600">{error}</p>{/if}
    </div>
    {@render attachNotes()}
  {:else}
    <form class="space-y-3" onsubmit={review}>
      <h1 class="text-lg font-semibold tracking-tight">Send email</h1>
      <p class="text-[13px] text-neutral-500">From {FROM_NAME} <code class="font-mono">&lt;elton@actions.life&gt;</code></p>
      <div class="flex max-h-40 flex-wrap gap-1 overflow-y-auto border-b border-neutral-200 pb-2">
        <span class="pt-0.5 text-[13px] text-neutral-500">To</span>
        {#each chosen as p (p.uid)}
          <span class="inline-flex max-w-full items-center rounded-full border border-neutral-200 bg-neutral-50 py-0.5 pl-2 pr-0.5 font-mono text-[13px]">
            <span class="min-w-0 truncate">{p.email}</span>
            <button type="button" class="size-5 text-neutral-400" aria-label="Remove {p.email}" onclick={() => (checkedUids = checkedUids.filter((id) => id !== p.uid))}>×</button>
          </span>
        {:else}
          <span class="pt-0.5 text-[14px] text-neutral-400">Check users in the list.</span>
        {/each}
      </div>
      <label class="block space-y-0.5">
        <span class="text-[13px] text-neutral-500">Subject</span>
        <input class="w-full rounded-md border border-neutral-200 px-2 py-1 text-[14px]" required bind:value={subject} />
      </label>
      <label class="block space-y-0.5">
        <span class="text-[13px] text-neutral-500">Body</span>
        <textarea class="w-full min-h-32 rounded-md border border-neutral-200 px-2 py-1 text-[14px]" required bind:value={content}></textarea>
      </label>
      <div
        class="space-y-1.5"
        role="group"
        aria-label="Attachments"
        ondragover={onAttachDragOver}
        ondragleave={onAttachDragLeave}
        ondrop={onAttachDrop}
      >
        <label
          class={[
            'relative inline-flex cursor-pointer items-center gap-1.5 rounded-md border bg-white px-2.5 py-1 text-[14px]',
            dropOver ? 'border-neutral-400 bg-neutral-50' : 'border-neutral-200 hover:bg-neutral-50',
            attaching && 'pointer-events-none opacity-50',
          ]}
        >
          <svg class="size-3.5" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M6.5 8.5 9 6a2.12 2.12 0 1 1 3 3l-3.8 3.8a3.18 3.18 0 0 1-4.5-4.5l4-4a1.06 1.06 0 0 1 1.5 1.5L6 9" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          {attaching ? 'Attaching…' : dropOver ? 'Drop to attach' : 'Attach'}
          <input
            class="hidden"
            type="file"
            multiple
            accept="image/*,video/*"
            disabled={attaching}
            onchange={addFiles}
          />
        </label>
        {#each attachments as a, i (a.url)}
          <div class="flex items-center gap-2 rounded-md border border-neutral-200 py-1 pl-1 pr-1 text-[13px]">
            {#if a.file.type.startsWith('image/')}
              <img src={a.url} alt="" class="size-8 rounded object-cover" />
            {:else}
              <span class="flex size-8 items-center justify-center rounded bg-neutral-50 text-neutral-400" aria-hidden="true">
                <svg class="size-3.5" viewBox="0 0 16 16" fill="none"><path d="M5 2.5h4.5L12.5 6v7.5A1 1 0 0 1 11.5 14.5h-7A1 1 0 0 1 3.5 13.5v-10A1 1 0 0 1 4.5 2.5H5Z" stroke="currentColor" stroke-width="1.25" /><path d="M9.5 2.5V6h3.5" stroke="currentColor" stroke-width="1.25" /></svg>
              </span>
            {/if}
            <span class="min-w-0 flex-1 truncate">{a.file.name}</span>
            <span class="shrink-0 tabular-nums text-neutral-400">{fmtSize(a.file.size)}</span>
            <button type="button" class="flex size-5 shrink-0 items-center justify-center rounded text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700" aria-label="Remove {a.file.name}" onclick={() => removeAttach(i)}>×</button>
          </div>
        {/each}
        {@render attachNotes()}
      </div>
      <button type="submit" class={btn} disabled={chosen.length === 0 || overLimit || attaching}>Review</button>
    </form>
  {/if}
  </div>
</dialog>

<style>
  dialog.mail {
    position: fixed;
    inset: 0;
    margin: auto;
    width: fit-content;
    height: fit-content;
    max-height: calc(100dvh - 2rem);
    overflow: auto;
    border: 0;
    padding: 0;
    border-radius: 24px;
    background: white;
  }
  dialog.mail::backdrop {
    background: rgb(0 0 0 / 0.8);
  }
  input[type='file'].hidden {
    display: none;
  }
</style>
