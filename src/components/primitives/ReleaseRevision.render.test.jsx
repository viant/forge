// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { conflictsAtPriority } from './ReleasePolicies.jsx';
import ReleaseRevision, { componentReleaseAPI } from './ReleaseRevision.jsx';
import { createReleaseMCPAdapter } from './releaseMCPAdapter.js';

const role = (id, priority) => ({
  revision: 1,
  resource: { tenant: 'team', kind: 'policy', id, version: 'logical' },
  displayName: id,
  policies: { execute: { mode: 'protected', priority, rule: { kind: 'role', value: id } } },
});
const root = { uri: 'component://example/reader', kind: 'component', version: 6, hash: 'six' };
const other = { ...root, uri: 'component://example/sibling', hash: 'sibling' };
const key = (name) => ({ namespace: 'example', name });
const policy = (id, priority) => role(id, priority);
const audience = [policy('testers', 300), policy('readers', 0), policy('variant', 100)];
const link = (p) => ({ resource: p.resource, revision: p.revision });
function fixture() {
  const channels = new Map(
    ['Draft', 'Production', 'Variant'].map((name, i) => [
      name,
      {
        status: 'active',
        activated: true,
        channel: {
          key: key(name),
          policies: [link(audience[i])],
          revision: 2,
          activeBundleHash: 'initial',
        },
        bundle: {
          roots: i === 0 ? [root] : [{ ...root, version: i === 1 ? 5 : 4, hash: 'older' + i }, other],
        },
      },
    ])
  );
  const createNamedPolicy = vi.fn(async (id, definition) => ({
    ...definition,
    resource: { tenant: 'team', kind: 'policy', id, version: 'logical' },
    revision: 1,
  }));
  const callTool = vi.fn(async (method, input) => {
    if (method === 'releases/list') return { channels: [...channels.values()] };
    if (method === 'releases/candidates')
      return { artifacts: [{ root, revisionAuthor: 'verified-author', sourceRevision: 7 }] };
    if (method === 'releases/publish') {
      const previous = channels.get(input.name);
      if (input.expectedRevision !== (previous?.channel.revision || 0)) throw Error('Revision conflict');
      const result = {
        status: input.inactive ? 'inactive' : 'active',
        activated: !input.inactive,
        channel: {
          key: key(input.name),
          description: input.description,
          public: input.public,
          policies: input.policies,
          revision: input.expectedRevision + 1,
          activeBundleHash: 'saved-' + input.name,
        },
        bundle: { inactive: input.inactive, roots: input.roots },
      };
      channels.set(input.name, result);
      return result;
    }
    throw Error(method);
  });
  const api = createReleaseMCPAdapter({
    callTool,
    namespace: 'example',
    listPolicies: async () => audience,
    createNamedPolicy,
  });
  return { api, channels, createNamedPolicy, callTool };
}
async function open(f, extra = {}) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const app = createRoot(host),
    applied = vi.fn();
  await act(async () =>
    app.render(
      <ReleaseRevision
        api={f.api}
        namespace="example"
        title="Reader"
        uri={root.uri}
        version={6}
        sourceRevision={7}
        onClose={() => {}}
        onApplied={applied}
        {...extra}
      />
    )
  );
  const button = (text) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
  const click = async (el) => act(async () => el.click());
  const radio = (value) => document.querySelector('input[value="' + value + '"]');
  return {
    applied,
    click,
    button,
    radio,
    close: async () => {
      await act(async () => app.unmount());
      host.remove();
    },
  };
}
it('creates exactly one stamp then assigns its recorded author through one protected named policy', async () => {
  const f = fixture();
  f.channels.clear();
  const create = vi.fn(async () => ({ version: 6, sourceRevision: 7 }));
  const d = await open(f, { onCreate: create });
  try {
    expect(d.radio('author').checked).toBe(true);
    await d.click(d.button('Create revision'));
    expect(create).toHaveBeenCalledOnce();
    expect(f.createNamedPolicy).toHaveBeenCalledOnce();
    expect(f.createNamedPolicy.mock.calls[0][1].policies.execute).toEqual({
      mode: 'protected',
      priority: 400,
      rule: { kind: 'subject', value: 'verified-author' },
    });
    expect(d.applied).toHaveBeenCalledWith({ version: 6, audience: 'Author only' });
    expect(f.callTool.mock.calls.filter(([m]) => m === 'releases/candidates')).toEqual([
      ['releases/candidates', { namespace: 'example', uri: root.uri, version: 6 }],
    ]);
  } finally {
    await d.close();
  }
});
it('promotes v6, reads it back, keeps unrelated pins and makes the empty draft inactive', async () => {
  const f = fixture(),
    d = await open(f);
  try {
    await d.click(d.radio('draft'));
    await d.click(d.radio('release'));
    expect(d.radio('author').checked || d.radio('draft').checked).toBe(false);
    const select = document.querySelector('select');
    await act(async () => {
      select.value = 'Production';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.body.textContent).toContain('Replaces v5');
    expect(document.body.textContent).toContain('v6 will leave Draft.');
    expect(document.body.textContent).toContain('inactive and keep its audience and priority');
    expect(document.body.textContent).toContain('Priority 0');
    await d.click(d.button('Assign revision'));
    expect(d.applied).toHaveBeenCalledWith({ version: 6, audience: 'Production' });
    expect(f.channels.get('Production').bundle.roots).toEqual([other, root]);
    expect(f.channels.get('Draft').status).toBe('inactive');
    expect(
      f.callTool.mock.calls.filter(([method]) => method === 'releases/list').map(([, args]) => args.name)
    ).toEqual([undefined, 'Production', 'Draft']);
    expect(f.channels.get('Variant').channel.revision).toBe(2);
    expect(f.createNamedPolicy).not.toHaveBeenCalled();
  } finally {
    await d.close();
  }
});
it('stops on a stale validated component without assigning or cloning it', async () => {
  const f = fixture(),
    d = await open(f, { sourceRevision: 8 });
  try {
    expect(document.body.textContent).toContain('validated source changed');
    expect(d.button('Assign revision').disabled).toBe(true);
    expect(f.callTool.mock.calls.some(([m]) => m === 'releases/publish')).toBe(false);
  } finally {
    await d.close();
  }
});
it('does not invent operations for old workbench bindings', () => {
  expect(componentReleaseAPI({ listReleasePolicies() {} }, 'example')).toBeNull();
});

it('separates distinct verified authors but flags overlapping roles at the same priority', () => {
  const subject = (value) => ({
    policies: { execute: { priority: 400, mode: 'protected', rule: { kind: 'subject', value } } },
  });
  expect(conflictsAtPriority(subject('one'), subject('two'))).toBe(false);
  expect(conflictsAtPriority(subject('one'), subject('one'))).toBe(true);
  expect(conflictsAtPriority(subject('one'), role('B', 400))).toBe(true);
  expect(conflictsAtPriority(role('A', 400), role('B', 400))).toBe(true);
});

it('assigns a component to an active public release without changing its audience or sibling pins', async () => {
  const f = fixture();
  f.channels.delete('Production');
  f.channels.set('Community', {
    status: 'active', activated: true,
    channel: { key: { ...key('Community'), scope: 'namespace' }, public: true, revision: 1 },
    bundle: { roots: [other] },
  });
  const d = await open(f);
  try {
    await d.click(d.radio('release'));
    const select = document.querySelector('select');
    expect([...select.options].map(o => o.value)).toContain('Community');
    await act(async () => {
      select.value = 'Community';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.body.textContent).toContain('Public');
    await d.click(d.button('Assign revision'));
    const writes = f.callTool.mock.calls.filter(([m]) => m === 'releases/publish').map(([, v]) => v);
    expect(writes[0]).toMatchObject({
      namespace: 'example', scope: 'namespace', name: 'Community',
      expectedRevision: 1, roots: [other, root], policies: [], public: true,
    });
    expect(f.createNamedPolicy).not.toHaveBeenCalled();
    expect(d.applied).toHaveBeenCalledWith({ version: 6, audience: 'Community' });
  } finally {
    await d.close();
  }
});

it('suggests the host tester role only for a new Draft and preserves an edited value', async () => {
  const f = fixture();
  f.channels.clear();
  const d = await open(f, { defaultDraftRole: 'EXAMPLE_TESTERS' });
  try {
    await d.click(d.radio('draft'));
    const tester = () => document.querySelector('input[aria-label="Tester role"]');
    expect(tester().value).toBe('EXAMPLE_TESTERS');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(tester(), 'CUSTOM_TESTERS');
      tester().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await d.click(d.radio('release'));
    const select = document.querySelector('select');
    await act(async () => {
      select.value = 'production';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.querySelector('input[aria-label="Production role"]').value).toBe('');
    await d.click(d.radio('draft'));
    expect(tester().value).toBe('CUSTOM_TESTERS');
    await d.click(d.button('Assign revision'));
    expect(f.createNamedPolicy.mock.calls[0][1].policies.execute).toMatchObject({
      priority: 300, rule: { kind: 'role', value: 'CUSTOM_TESTERS' },
    });
  } finally {
    await d.close();
  }
});

it('checks public priority before assigning and never treats a public draft as a tester audience', async () => {
  const f = fixture();
  f.channels.set('Draft', {
    status: 'active', activated: true,
    channel: { key: key('Draft'), public: true, revision: 1 },
    bundle: { roots: [other] },
  });
  const d = await open(f);
  try {
    expect(d.radio('draft').disabled).toBe(true);
    await d.click(d.radio('release'));
    const select = document.querySelector('select');
    await act(async () => {
      select.value = 'Draft';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await d.click(d.button('Assign revision'));
    expect(document.body.textContent).toContain('Priority 0 conflicts with Production');
    expect(f.callTool.mock.calls.some(([method]) => method === 'releases/publish')).toBe(false);
  } finally {
    await d.close();
  }
});
