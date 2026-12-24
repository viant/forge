// Run with npm run test:releases:browser. The isolated inventory never
// contacts a live management service. The signed MCP flow runs in Datly Studio.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { buildSync } from 'esbuild';
import { chromium } from 'playwright';

const output = process.env.RELEASE_SCREENSHOTS;
if (output) fs.mkdirSync(output, { recursive: true });
const code = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import '@blueprintjs/core/lib/css/blueprint.css';
import ReleaseManager from './src/components/primitives/ReleaseManager.jsx';
const candidates=Array.from({length:73},(_,i)=>({kind:'component',uri:'component://demo/reader-'+i,title:'Reader '+(i+1),version:1,hash:'a'.repeat(64)}))
const policies=['viewers','testers','variant A','variant B'].map((displayName,i)=>({resource:{id:'p'+i,kind:'policy',version:'logical',tenant:'tenant'},displayName,revision:1,policies:{execute:{mode:'protected',priority:[0,300,200,100][i],rule:{kind:'role',value:['ROLE_VIEWER','ROLE_TESTER','ROLE_A','ROLE_B'][i]}}}}))
const channels=['Production','Draft','Variant A','Variant B'].map((name,i)=>({key:{name,namespace:'demo',scope:'namespace'},policies:[policies[i]],revision:2,activated:true,description:'Demo '+name,releaseStatus:'active',activeBundleHash:'x'+i,bundle:{roots:i?[{...candidates[0],version:i+1}]:candidates.slice(0,68)}}))
const api={list:async()=>channels,candidates:async()=>candidates,policies:async()=>policies,history:async()=>[],createNamedPolicy:async(id,def)=>{window.policyCreated=def;return {...def,revision:1,resource:{id,kind:'policy',version:'logical',tenant:'tenant'}}}}
createRoot(document.getElementById('root')).render(<ReleaseManager api={api} channelKey={{namespace:'demo',scope:'namespace'}} initialChannel={channels[0].key}/>)
`;
const built = buildSync({
  stdin: { contents: code, resolveDir: process.cwd(), loader: 'jsx' },
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: 'editor.js',
  write: false,
  loader: {
    '.woff2': 'dataurl',
    '.woff': 'dataurl',
    '.ttf': 'dataurl',
    '.svg': 'dataurl',
    '.eot': 'dataurl',
    '.js': 'jsx',
  },
  bundle: true,
  logLevel: 'error',
  minify: true,
});
const b = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
try {
  const errors = [];
  for (const [width, theme] of [
    [1240, 'light'],
    [390, 'light'],
    [1240, 'dark'],
    [390, 'contrast'],
  ]) {
    const p = await b.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    p.setDefaultTimeout(10000);
    await p.setViewportSize({ width, height: 860 });
    await p.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0;padding:16px;font:14px -apple-system,sans-serif;--forge-border-color:#c7d2de;--forge-surface:white;color:#19253a}</style><div id=root></div>',
      })
    );
    await p.goto('https://studio.example.test/releases');
    if (theme !== 'light')
      await p.evaluate((theme) => {
        const dark = theme === 'dark';
        if (dark) document.body.classList.add('bp6-dark');
        const values = dark
          ? ['#1a2635', '#223548', '#485b73', '#d2ddf4', '#9cc5ff']
          : ['#fffef9', '#fff5da', '#b1a493', '#4b3e34', '#753405'];
        ['surface', 'surface-muted', 'border-color', 'text-secondary', 'accent-color'].forEach((key, i) =>
          document.body.style.setProperty('--forge-' + key, values[i])
        );
        document.body.style.background = values[0];
        document.body.style.color = dark ? '#f1f6ff' : '#30221c';
        document.body.style.fontFamily = dark ? 'system-ui' : 'Georgia,serif';
      }, theme);
    for (const file of built.outputFiles)
      if (file.path.endsWith('.css')) await p.addStyleTag({ content: file.text });
    await p.addScriptTag({ content: built.outputFiles.find((f) => f.path.endsWith('.js')).text });
    const capture = async (suffix) => {
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
      if (output)
        await p.screenshot({
          path: path.join(output, 'editor' + width + (theme === 'light' ? '' : theme) + suffix + '.png'),
          animations: 'disabled',
        });
    };
    const btn = (name) => p.getByRole('button', { name, exact: true });
    await p.getByText('Included resources (68)').waitFor();
    await capture('');

    await btn('Add resources').focus();
    await p.keyboard.press('Enter');
    const d = p.getByRole('dialog');
    await d.waitFor();
    assert.equal(await d.getByRole('checkbox').count(), 5);
    await capture('add');
    await d.locator('label').filter({ hasText: 'Reader 69' }).first().click();
    await btn('Add selected').click();
    await d.waitFor({ state: 'detached' });
    await p.getByText('Included resources (69)').waitFor();
    await p.locator('.forge-release-diff summary').click();
    await btn('Undo change').click();
    await p.getByText('Included resources (68)').waitFor();
    await btn('Release policies').click();
    await d.getByText('ROLE_TESTER', { exact: false }).first().waitFor();

    await capture('policy');
    const drawer = await d.elementHandle();
    await btn('Assign roles').click();
    assert.ok(await d.evaluate((now, prior) => now === prior, drawer));
    assert.equal(await d.getAttribute('aria-label'), 'Create policy');
    const input = d.getByLabel('Role name');
    await input.fill('ROLE_SECOND');
    await input.press('Enter');
    await d.locator('label').filter({ hasText: 'ROLE_VIEWER' }).click();
    await d.getByText('Gets Production · v1').waitFor();
    await btn('All roles (AND)').click();
    await d.getByText('No matching release').waitFor();
    await d.locator('label').filter({ hasText: 'ROLE_SECOND' }).click();
    await d.getByText('Gets Production · v1').waitFor();
    const rank = d.getByRole('spinbutton');
    await rank.fill('300');
    assert.ok(await btn('Create and select policy').isDisabled());
    await rank.fill('25');
    await capture('create');
    assert.ok(await d.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await btn('Create and select policy').click();
    if (await d.getByRole('alert').count()) throw new Error(await d.getByRole('alert').first().textContent());
    await d.waitFor({ state: 'detached' });
    assert.equal(await p.evaluate(() => window.policyCreated.policies.execute.rule.kind), 'all');
    await btn('Add existing').click();
    await d.getByRole('searchbox').fill('tester');
    await d.locator('.forge-policy-row').filter({ hasText: 'testers' }).locator('label').click();
    await d.getByRole('searchbox').fill('');
    assert.equal(await d.getByRole('checkbox').count(), 4);
    await capture('pick');
    await btn('Add selected').click();
    await d.waitFor({ state: 'detached' });
    await p.getByRole('button', { name: 'Remove testers', exact: true }).click();
    await btn('Undo').click();
    await capture('selected');
    const trigger = btn('Add existing');
    await trigger.focus();
    await p.keyboard.press('Enter');
    await d.getByRole('searchbox').waitFor();
    assert.equal(await d.getByRole('checkbox').count(), 3);
    await p.waitForFunction(() => document.activeElement?.type === 'search');
    await p.keyboard.press('Escape');
    await d.waitFor({ state: 'detached' });
    await p.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Add existing');
    console.log(
      width,
      theme,
      '68 included · role conditions · conflict · creation · selection · undo and focus passed'
    );
    await p.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
