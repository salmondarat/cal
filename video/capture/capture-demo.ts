/**
 * Captures the real Relate Social UI for the TikTok audit demo video.
 *
 * The browser drives the public site (through the Cloudflare tunnel) so the
 * footage shows the same domain TikTok's reviewers will open. Nothing here
 * is mocked: every screenshot is the actual application.
 *
 * DEMO_PUBLISH=1 performs a real publish to the connected account.
 * DEMO_PUBLISH=0 (default) stops before publishing, so the capture is safe
 * to re-run while the account is not ready for a live post.
 */
import {mkdir, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import puppeteer, {type Browser, type Page} from 'puppeteer-core';
import 'dotenv/config';

const SITE = process.env.DEMO_SITE_URL || 'https://relate.internalc.my.id/';
const CHROME = '/usr/bin/chromium';
const SHOTS_DIR = path.resolve('video/public/shots');
const MEDIA_FILE = path.resolve('video/assets/demo-clip.mp4');
const POST_TITLE = 'TikTok Post Demo';
const CAPTION =
  'Demo post created by Relate Social to verify the TikTok Content Posting API integration. #relatesocial #demo';
const SHOULD_PUBLISH = process.env.DEMO_PUBLISH === '1';

/**
 * Generates the demo clip when it is missing, so a capture never depends on
 * a file that a reboot or a /tmp cleanup took away. 1080x1920 (9:16), 8s,
 * h264 — a valid TikTok video.
 */
function ensureDemoMedia(): void {
  if (existsSync(MEDIA_FILE)) return;
  execFileSync('mkdir', ['-p', path.dirname(MEDIA_FILE)]);
  const filter = [
    "drawtext=fontfile=/usr/share/fonts/TTF/DejaVuSans-Bold.ttf:text='TikTok Post Demo':fontcolor=white:fontsize=76:x=(w-text_w)/2:y=(h/2)-60",
    "drawtext=fontfile=/usr/share/fonts/TTF/DejaVuSans.ttf:text='Relate Social - Content Posting API':fontcolor=white@0.85:fontsize=34:x=(w-text_w)/2:y=(h/2)+50",
  ].join(',');
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'gradients=s=1080x1920:d=8:c0=0x6d28d9:c1=0x0ea5e9:speed=0.03',
    '-vf', filter,
    '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    MEDIA_FILE,
  ]);
  console.log(`generated demo media: ${MEDIA_FILE}`);
}

type Shot = {name: string; note: string};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({path: path.join(SHOTS_DIR, `${name}.png`)});
  console.log(`shot: ${name}`);
}

/** Clicks through the DOM so React handlers fire even for off-screen nodes. */
async function clickText(page: Page, text: string, exact = false): Promise<boolean> {
  const clicked = await page.evaluate(
    (needle, exactMatch) => {
      const nodes = Array.from(document.querySelectorAll('button, [role="button"], a'));
      const match = nodes.find((node) => {
        const label = (node.textContent || '').trim();
        return exactMatch ? label === needle : label.includes(needle);
      });
      if (!match) return false;
      (match as HTMLElement).click();
      return true;
    },
    text,
    exact,
  );
  console.log(`${clicked ? 'click' : 'MISS '}: ${text}`);
  return clicked;
}

async function fillField(page: Page, selector: string, value: string): Promise<void> {
  await page.waitForSelector(selector, {timeout: 15000});
  await page.focus(selector);
  await page.$eval(selector, (element) => {
    (element as HTMLInputElement).value = '';
  });
  await page.type(selector, value, {delay: 8});
}

async function setDateTime(page: Page, selector: string, value: string): Promise<void> {
  await page.waitForSelector(selector, {timeout: 15000});
  await page.$eval(
    selector,
    (element, nextValue) => {
      const input = element as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, nextValue);
      input.dispatchEvent(new Event('input', {bubbles: true}));
      input.dispatchEvent(new Event('change', {bubbles: true}));
    },
    value,
  );
}

async function waitForText(page: Page, text: string, timeout = 120000): Promise<void> {
  await page.waitForFunction(
    (needle) => (document.body.innerText || '').includes(needle),
    {timeout, polling: 500},
    text,
  );
}

async function login(page: Page): Promise<void> {
  await page.goto(`${SITE}gate/login`, {waitUntil: 'networkidle2', timeout: 60000});
  await page.waitForSelector('#p', {timeout: 30000});
  await page.type('#p', process.env.APP_PASSWORD || '', {delay: 12});
  await page.keyboard.press('Enter');
  await wait(2500);
  await page.goto(SITE, {waitUntil: 'networkidle2', timeout: 60000});
}

/** Keeps TikTok selected and clears every other platform chip. */
async function selectOnlyTikTok(page: Page): Promise<void> {
  const cleared: string[] = [];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const next = await page.evaluate(() => {
      const chips = Array.from(document.querySelectorAll('button')).filter((button) =>
        button.querySelector('div.text-xs'),
      );
      const chip = chips.find((candidate) => {
        const name = candidate.querySelector('div.text-xs')?.textContent?.trim() ?? '';
        return name !== 'TikTok' && candidate.className.includes('border-[#6d28d9]');
      });
      if (!chip) return null;
      const name = chip.querySelector('div.text-xs')?.textContent?.trim() ?? '';
      (chip as HTMLElement).click();
      return name;
    });
    if (!next) break;
    cleared.push(next);
    await wait(500);
  }
  console.log(`chips cleared: ${cleared.join(', ') || 'none'}`);
  await wait(700);
}

/** Fails loudly when the wrong channels are still selected. */
async function assertOnlyTikTokSelected(page: Page): Promise<void> {
  const state = await page.evaluate(() => {
    const chips = Array.from(document.querySelectorAll('button')).filter((button) =>
      button.querySelector('div.text-xs'),
    );
    const selected = chips
      .filter((chip) => chip.className.includes('border-[#6d28d9]'))
      .map((chip) => chip.querySelector('div.text-xs')?.textContent?.trim() ?? '');
    const activeLabel = Array.from(document.querySelectorAll('*')).find(
      (node) => /^\d+ active$/.test((node.textContent || '').trim()) && node.children.length === 0,
    )?.textContent?.trim();
    return {selected, activeLabel};
  });
  console.log(`channels selected: ${state.selected.join(', ')} (${state.activeLabel ?? '?'})`);
  if (state.selected.length !== 1 || state.selected[0] !== 'TikTok') {
    throw new Error(`Expected only TikTok selected, got: ${state.selected.join(', ') || 'none'}`);
  }
}

async function attachMedia(page: Page): Promise<void> {
  const input = await page.$('input[type="file"]');
  if (!input) throw new Error('Composer file input not found');
  await input.uploadFile(MEDIA_FILE);
  await wait(6000);
}

async function captureConnections(page: Page, shots: Shot[]): Promise<void> {
  await clickText(page, 'API connections');
  await wait(1800);
  // The settings modal opens on Instagram; switch to the TikTok tab so the
  // shot shows the granted TikTok scopes.
  await clickText(page, 'TikTok', true);
  await wait(1200);
  await shot(page, '02-connections-tiktok');
  shots.push({
    name: '02-connections-tiktok',
    note: 'The connected TikTok account, its granted scopes and the connection test.',
  });
  await clickText(page, 'Done');
  await wait(1000);
  await clickText(page, 'Social calendar');
  await wait(1500);
}

async function captureComposer(page: Page, shots: Shot[]): Promise<void> {
  const opened = await clickText(page, 'New post', true);
  if (!opened) throw new Error('Could not open the composer');
  await page.waitForSelector('input[type="file"]', {timeout: 20000});
  await wait(800);
  await shot(page, '03-composer-empty');
  shots.push({
    name: '03-composer-empty',
    note: 'The composer: caption, media, platform and schedule controls.',
  });

  await fillField(page, 'input[placeholder*="Q4 Product Launch"]', POST_TITLE);
  await fillField(page, 'textarea[placeholder*="Write your primary message"]', CAPTION);
  await attachMedia(page);
  await selectOnlyTikTok(page);
  await assertOnlyTikTokSelected(page);
  await setDateTime(page, 'input[type="date"]', '2026-11-06');
  await setDateTime(page, 'input[type="time"]', '18:30');
  await wait(1200);
  await shot(page, '04-composer-filled');
  shots.push({
    name: '04-composer-filled',
    note: 'A real 1080x1920 MP4 attached, caption written, TikTok the only channel, publish time set.',
  });
}

async function capturePublished(page: Page, shots: Shot[]): Promise<void> {
  await clickText(page, 'Publish now');
  await waitForText(page, 'Published', 300000);
  await wait(1200);
  await shot(page, '05-publish-success');
  shots.push({
    name: '05-publish-success',
    note: 'Publishing finishes with a platform-success result for TikTok.',
  });

  await clickText(page, 'Manage posts');
  await wait(1800);
  await shot(page, '06-manage-posts');
  shots.push({name: '06-manage-posts', note: 'Published posts listed with their platform status.'});

  if (await clickText(page, POST_TITLE)) {
    await wait(1800);
    await shot(page, '07-publish-detail');
    shots.push({
      name: '07-publish-detail',
      note: 'The published post with its TikTok publish id and permalink.',
    });
    await clickText(page, 'Run checks');
    await wait(5000);
    await shot(page, '08-run-checks');
    shots.push({
      name: '08-run-checks',
      note: 'Run checks validates the token, media and the account limits before publishing.',
    });
  }
}

/**
 * Opens an existing post and runs the pre-flight checks. This only validates
 * the token, the media and the account limits — it never publishes.
 */
async function captureChecks(page: Page, shots: Shot[]): Promise<void> {
  await clickText(page, 'Manage posts');
  await wait(1800);
  if (await clickText(page, POST_TITLE)) {
    await wait(1800);
    await clickText(page, 'Run checks');
    await wait(6000);
    // The pre-flight panel is a collapsed <details>; open it and bring it
    // into view so the shot shows the actual validation results.
    await page.evaluate(() => {
      const summary = Array.from(document.querySelectorAll('summary')).find((node) =>
        (node.textContent || '').includes('Pre-flight checks'),
      );
      const details = summary?.parentElement as HTMLDetailsElement | undefined;
      if (details && !details.open) (summary as HTMLElement).click();
      details?.scrollIntoView({block: 'center'});
    });
    await wait(1200);
    await shot(page, '05-run-checks');
    shots.push({
      name: '05-run-checks',
      note: 'Run checks validates the token, the media and the account limits before publishing.',
    });
    await page.keyboard.press('Escape');
    await wait(800);
  }
}

async function captureFlow(browser: Browser): Promise<Shot[]> {
  const page = await browser.newPage();
  await page.setViewport({width: 1600, height: 900, deviceScaleFactor: 1});
  const shots: Shot[] = [];

  await login(page);
  await page.waitForSelector('button', {timeout: 30000});
  await wait(1500);
  await shot(page, '01-dashboard');
  shots.push({name: '01-dashboard', note: 'The Relate Social dashboard at relate.internalc.my.id.'});

  await captureConnections(page, shots);
  await captureComposer(page, shots);

  if (SHOULD_PUBLISH) {
    await capturePublished(page, shots);
  } else {
    console.log('dry run: skipping the publish step (set DEMO_PUBLISH=1 to publish)');
    await clickText(page, 'Cancel');
    await wait(800);
    await captureChecks(page, shots);
  }

  await page.close();
  return shots;
}

async function main(): Promise<void> {
  await mkdir(SHOTS_DIR, {recursive: true});
  ensureDemoMedia();
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars'],
  });
  try {
    const shots = await captureFlow(browser);
    await writeFile(path.join(SHOTS_DIR, 'shots.json'), JSON.stringify(shots, null, 2));
    console.log(`captured ${shots.length} shots`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error('capture failed:', error);
  process.exit(1);
});
