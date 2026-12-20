import './index.css'

// Reading, navigating, searching and downloading Markdown work without scripts.
const menu = document.querySelector<HTMLDetailsElement>('.more-actions')
const markdown = document.querySelector<HTMLAnchorElement>('[data-markdown]')
const copy = document.querySelector<HTMLButtonElement>('[data-copy]')
const toggle = document.querySelector<HTMLButtonElement>('[data-toggle]')
const source = document.querySelector<HTMLPreElement>('#source')
const rendered = document.querySelector<HTMLElement>('#rendered')
const feedback = document.querySelector<HTMLElement>('.feedback')
if (menu && markdown && copy && toggle && source && rendered && feedback) {
  let text: string | undefined
  const read = async () => {
    if (text === undefined) {
      const response = await fetch(markdown.href, { cache: 'no-store' })
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/markdown'))
        throw new Error('Unavailable')
      text = await response.text()
    }
    return text
  }
  menu.hidden = false
  toggle.onclick = async () => {
    menu.open = false
    menu.querySelector('summary')?.focus()
    toggle.disabled = true
    feedback.textContent = ''
    try {
      if (source.hidden) source.textContent = await read()
      source.hidden = !source.hidden
      rendered.hidden = !source.hidden
      toggle.setAttribute('aria-pressed', String(!source.hidden))
      toggle.querySelector('span')!.textContent = source.hidden ? 'Source' : 'Rendered'
    } catch {
      feedback.textContent = 'Could not load the source. Try the Markdown link.'
    } finally {
      toggle.disabled = false
    }
  }
  copy.onclick = async () => {
    menu.open = false
    menu.querySelector('summary')?.focus()
    copy.disabled = true
    feedback.textContent = ''
    try {
      const content = await read()
      await navigator.clipboard.writeText(content)
      feedback.textContent = 'Markdown copied.'
    } catch {
      feedback.textContent = 'Copy unavailable. Open the Markdown link to copy the text manually.'
    } finally {
      copy.disabled = false
    }
  }
}
for (const menu of document.querySelectorAll<HTMLDetailsElement>('.more-topics,.more-actions')) {
  document.addEventListener('click', (event) => {
    if (menu.open && !menu.contains(event.target as Node)) menu.open = false
  })
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      menu.open = false
      menu.querySelector('summary')?.focus()
    }
  })
}
const charts = document.querySelectorAll<HTMLElement>('[data-chart]')
if (charts.length) {
  void import('chart.js/auto')
    .then(({ default: Chart }) => {
      for (const element of charts) {
        try {
          element.hidden = false
          const spec = JSON.parse(element.dataset.chart!)
          if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) spec.options.animation = false
          new Chart(element.querySelector('canvas')!, spec)
        } catch {
          element.hidden = true
        }
      }
    })
    .catch(() => {
      /* Each chart has an accessible HTML data table. */
    })
}
