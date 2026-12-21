import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { readerFixture } from './lib/reader-fixture.mjs'

export async function openBrowser() {
  const channel =
    process.env.PLAYWRIGHT_CHANNEL || (existsSync(chromium.executablePath()) ? undefined : 'chrome')
  return chromium.launch({ channel })
}

export async function exerciseReader(browser, origin, output = 'output/playwright/v1') {
  await mkdir(output, { recursive: true })
  const errors = []
  const page = await browser.newPage({
    timezoneId: 'America/Los_Angeles',
    viewport: { width: 1350, height: 935 },
  })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  const scripts = []
  page.on('request', (req) => {
    if (req.resourceType() === 'script') scripts.push(req.url())
  })
  const shot = (name) => page.screenshot({ path: output + '/' + name + '.png', animations: 'disabled' })
  const noOverflow = async () =>
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      page.url(),
    )
  async function checkSearchLayout() {
    const layout = await page.locator('form.search').evaluate((form) => {
      const label = form.querySelector('label')
      const input = form.querySelector('input[type=search]')
      const style = getComputedStyle(input, '::placeholder')
      const canvas = document.createElement('canvas').getContext('2d')
      canvas.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
      const text = canvas.measureText(input.placeholder).width
      const available =
        input.clientWidth -
        parseFloat(getComputedStyle(input).paddingLeft) -
        parseFloat(getComputedStyle(input).paddingRight)
      const title = document.querySelector('.lead h2').getBoundingClientRect()
      return {
        width: innerWidth,
        labelHeight: label.clientHeight,
        lineHeight: parseFloat(getComputedStyle(label).lineHeight),
        available,
        text,
        visible: title.bottom < innerHeight,
      }
    })
    assert.ok(
      layout.labelHeight <= Math.ceil(layout.lineHeight) + 1,
      'Search label wrapped ' + JSON.stringify(layout),
    )
    assert.ok(layout.available >= layout.text, 'Search hint clipped ' + JSON.stringify(layout))
    assert.ok(layout.visible, 'First story title below the fold ' + JSON.stringify(layout))
  }
  await page.goto(origin + '/publications')
  await checkSearchLayout()
  assert.equal(await page.locator('.story').count(), 12)
  assert.equal(
    await page
      .locator('.lead .eyebrow span')
      .innerText()
      .then((s) => s.toLowerCase()),
    'featured',
  )
  assert.ok(!scripts.some((s) => s.includes('auto-')))
  assert.doesNotMatch(await page.locator('.lead p').innerText(), /[|$]/)
  await noOverflow()
  await shot('directory')
  await page.getByRole('link', { name: 'Next', exact: true }).click()
  assert.equal(await page.locator('.story').count(), 3)
  await page.getByRole('link', { name: 'Previous', exact: true }).click()
  await page.getByRole('searchbox').fill('northern lake')
  await page.getByRole('searchbox').press('Enter')
  await page.waitForURL(/q=northern/)
  assert.equal(await page.locator('.story').count(), 1)
  await page.getByText('Clear filters').click()
  await page.locator('.topics > a').filter({ hasText: 'Ecology' }).click()
  assert.equal(await page.locator('.story').count(), 1)
  await page.locator('.lead h2 a').click()
  await page.waitForURL(/winter-light$/)
  assert.match(await page.locator('time').first().innerText(), /December 7, 2026/)
  assert.ok((await page.locator('.katex').count()) > 0)
  assert.equal(await page.locator('.related .story').count(), 1)
  await shot('article')
  await page.locator('.more-actions summary').click()
  await page.getByRole('button', { name: 'Source' }).click()
  await page.locator('#source').waitFor({ state: 'visible' })
  assert.match(await page.locator('#source').innerText(), /## Overview/)
  await page.locator('.more-actions summary').click()
  await page.getByRole('button', { name: 'Rendered' }).click()
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('Denied')
        },
      },
    }),
  )
  await page.locator('.more-actions summary').click()
  await page.getByRole('button', { name: 'Copy Markdown' }).click()
  await page.getByText(/Copy unavailable/).waitFor()
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.testCopied = text
        },
      },
    }),
  )
  await page.locator('.more-actions summary').click()
  await page.getByRole('button', { name: 'Copy Markdown' }).click()
  await page.getByText('Markdown copied.').waitFor()
  assert.match(await page.evaluate(() => window.testCopied), /## Overview/)
  await page.locator('.article-head .byline a').first().click()
  await page.waitForURL(/author=Alex/)
  assert.equal(await page.locator('h1').innerText(), 'Alex Lee')
  await page.goto(origin + '/publications/shoreline')
  await page.locator('canvas').waitFor({ state: 'visible' })
  assert.ok(scripts.some((s) => s.includes('auto-')))
  await page.locator('details summary').filter({ hasText: 'Chart data' }).click()
  await page.locator('[data-chart]').scrollIntoViewIfNeeded()
  await shot('chart')
  for (const width of [320, 365, 366, 390, 700, 701, 768, 1024]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(origin + '/publications')
    await noOverflow()
    await checkSearchLayout()
    if (width === 390) await shot('mobile-directory')
    await page.locator('.lead h2 a').click()
    await noOverflow()
    if (width === 390) await shot('mobile-article')
    if (width < 960) {
      const mobile = page.locator('.mobile-toc')
      await mobile.locator('summary').click()
      await mobile.getByText('Methods').click()
      await page.waitForURL(/#methods$/)
    }
  }
  assert.deepEqual(errors, [])
  await page.close()
  const plain = await browser.newPage({ javaScriptEnabled: false })
  await plain.goto(origin + '/publications')
  await plain.locator('.lead h2 a').click()
  assert.ok(await plain.getByText(/instruments recorded/).isVisible())
  assert.ok(!(await plain.locator('[data-toggle]').isVisible()))
  await plain.getByText('Markdown', { exact: true }).click()
  assert.match(await plain.locator('body').innerText(), /## Field observations/)
  await plain.close()
  console.log(
    'Passed desktop, mobile, keyboard search, paging, filters, charts, clipboard feedback, source and no-JS delivery',
  )
}
if (import.meta.main) {
  const fixture = await readerFixture()
  try {
    const browser = await openBrowser()
    try {
      await exerciseReader(browser, fixture.origin)
      const page = await browser.newPage()
      const url = fixture.origin + '/publications/winter-light'
      assert.equal((await page.goto(url)).status(), 200)
      const article = await fixture.store.getArticleByIdentifier('winter-light')
      await fixture.writer.updateArticle(article.id, { status: 'draft' })
      assert.equal((await page.reload()).status(), 404)
      await page.goto(fixture.origin + '/publications?q=winter+light')
      assert.equal(await page.locator('.story').count(), 0)
      await page.close()
    } finally {
      await browser.close()
    }
  } finally {
    await fixture.close()
  }
}
