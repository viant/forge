// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ComponentAccess } from './ComponentAccess.jsx';

it('shows server-reported tool revision, limits and namespace audiences without guessing access from roles', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const policy = {
    resource: { tenant: 'demo', kind: 'policy', id: 'review', version: 'logical' },
    revision: 2,
    displayName: 'Preview',
    policies: { execute: { priority: 300, mode: 'protected', rule: { kind: 'role', value: 'tester' } } },
  };
  const api = {
    namespaceId: 'abc',
    getNamespace: vi.fn(async () => ({
      namespaceId: 'abc',
      allowedRoles: ['viewer', 'team'],
      managerRoles: ['author'],
    })),
    listMCPTools: vi.fn(async () => [
      { name: 'reader.run', _meta: { 'viant.datly/source': { reportId: 'reader', version: 2 } } },
      { name: 'other.run', _meta: { 'viant.datly/source': { reportId: 'other', version: 7 } } },
    ]),
    checkCurrentAccess: vi.fn(async () => ({ bounded: true })),
    getResourceAccess: vi.fn(async (resource) => {
      if (resource.kind === 'namespace') throw Object.assign(Error('restricted'), { status: 403 });
      return {
        revision: 4,
        policies: { execute: { mode: 'protected', rule: { kind: 'role', value: 'operator' } } },
      };
    }),
    listReleaseChannels: vi.fn(async () => ({
      componentId: 'reader',
      componentAudiences: [
        {
          name: 'Draft',
          priority: 300,
          version: 2,
          selected: true,
          policy: { resource: policy.resource, revision: 1 },
        },
      ],
    })),
    listReleasePolicies: vi.fn(async () => [policy]),
  };
  try {
    await act(async () =>
      root.render(
        <ComponentAccess
          api={api}
          report={{ id: 'reader', namespace: 'demo' }}
          version={3}
          onClose={() => {}}
        />
      )
    );
    const body = document.body.textContent;
    for (const expected of [
      'Draft · v2',
      'Different from the editor',
      'viewer OR team',
      'tester',
      'Priority 300',
      'operator',
      'Allowed with data restrictions',
      'Permission denied',
    ])
      expect(body).toContain(expected);
    expect(body).not.toContain('other.run');
    expect(api.checkCurrentAccess).toHaveBeenCalledWith(
      { kind: 'component', id: 'reader', version: '2' },
      'execute'
    );
    expect(api.listMCPTools).not.toHaveBeenCalled();
    expect(api.listReleaseChannels).toHaveBeenCalledWith('demo', 'reader');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
