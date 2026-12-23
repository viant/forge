import React, { useEffect, useState } from 'react';
import { Spinner } from '@blueprintjs/core';
import Button from '../Button.jsx';
import ListPageDrawer, {
  ListPageDrawerBody,
  ListPageDrawerFooter,
  listPageDrawerSizes,
} from '../table/ListPageDrawer.jsx';
import { PolicyRules, currentPolicy, policyHeads, ruleText } from '../primitives/ReleasePolicies.jsx';
import '../primitives/ReleaseManager.css';

// Display server decisions for the current identity only. Roles visible to an
// editor are policy metadata, never a substitute for an execution decision.
async function inspect(operation) {
  try {
    return { value: await operation() };
  } catch (error) {
    return {
      error: error?.status === 403 || error?.code === 'forbidden' ? 'Permission denied' : 'Unavailable',
    };
  }
}
function Policy({ result }) {
  const document = result.value;
  if (result.error || !document?.policies) return <p>{result.error || 'Unavailable'}</p>;
  if (document.revision === 0) return <p>No saved policy for this revision.</p>;
  return (
    <dl>
      {['discover', 'describe', 'execute'].map((action) => {
        const rule = document.policies[action] || document.policies['*'];
        return (
          <div key={action}>
            <dt>{action}</dt>
            <dd>{rule ? ruleText(rule) : 'No explicit rule'}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function AccessBody({ api, namespace, id, version }) {
  const [result, setResult] = useState(null);
  const namespaceId = api.namespaceId;
  useEffect(() => {
    let live = true;
    const parent = { kind: 'namespace', id: namespaceId, version: '1' };
    const assignments = inspect(() =>
      api.listReleaseChannels
        ? api.listReleaseChannels(namespace, id)
        : api.callReleaseTool('releases/list', { namespace, componentId: id })
    );
    const active = assignments.then((r) =>
      r.value?.componentId === id ? r.value.componentAudiences || [] : null
    );
    const selected = active.then((rows) => rows?.find((r) => r.selected));
    const component = selected.then((row) => ({
      kind: 'component',
      id,
      version: String(row?.version ?? version),
    }));
    Promise.all([
      inspect(() => api.getNamespace(namespace)),
      component.then((ref) => inspect(() => api.getResourceAccess(ref))),
      inspect(() => api.getResourceAccess(parent)),
      component.then((ref) => inspect(() => api.checkCurrentAccess(ref, 'execute'))),
      assignments,
      active,
      selected,
      active.then((rows) =>
        rows?.some((r) => r.policy) ? inspect(() => api.listReleasePolicies()) : { value: [] }
      ),
    ]).then(([scope, componentPolicy, namespacePolicy, decision, releases, audiences, winning, policies]) => {
      if (live && api.namespaceId === namespaceId)
        setResult({
          scope,
          componentPolicy,
          namespacePolicy,
          decision,
          releases,
          audiences,
          winning,
          policies,
        });
    });
    return () => {
      live = false;
    };
  }, [api, namespaceId, namespace, id, version]);
  if (!result)
    return (
      <div role="status">
        <Spinner size={18} /> Checking access…
      </div>
    );
  const { scope, componentPolicy, namespacePolicy, decision, releases, audiences, winning, policies } =
    result;
  const ns = scope.value?.namespaceId === namespaceId ? scope.value : null;
  const inspected = winning?.version ?? version;
  const heads = policyHeads(Array.isArray(policies.value) ? policies.value : []);
  const checked = decision.value;
  const bounded = checked?.bounded ?? checked?.Bounded;
  const status =
    decision.error ||
    (checked?.effect === 'deny'
      ? 'Denied'
      : bounded === true
      ? 'Allowed with data restrictions'
      : bounded === false
      ? 'Allowed'
      : 'Unavailable');
  return (
    <div className="forge-release-policy-edit">
      <section>
        <h3>Release for your identity</h3>
        {winning ? (
          <p>
            <strong>
              {winning.name} · v{winning.version}
            </strong>{' '}
            · Highest matching priority {winning.priority}
            {winning.version !== version ? ' · Different from the editor' : ''}
          </p>
        ) : (
          <p>
            {!audiences
              ? releases.error || 'Release details unavailable'
              : audiences.length
              ? 'No matching release for your identity.'
              : 'No active release assignment. Check the component publication.'}
          </p>
        )}
        <p>
          Run policy for v{inspected} · <strong>{status}</strong>
        </p>
        <p>The release selects a revision. Namespace and component permissions still apply.</p>
      </section>
      <section>
        <h3>Namespace · {namespace}</h3>
        {ns ? (
          <>
            <p>
              View ·{' '}
              {ns.visibility === 'public'
                ? 'Public'
                : ns.allowedRoles?.join(' OR ') || 'No viewer roles listed'}
            </p>
            <p>Manage · {ns.managerRoles?.join(' OR ') || 'No manager roles listed'}</p>
          </>
        ) : (
          <p>{scope.error || 'Unavailable'}</p>
        )}
        <details>
          <summary>Inherited defaults</summary>
          <Policy result={namespacePolicy} />
        </details>
      </section>
      <section>
        <h3>Component · v{inspected}</h3>
        <Policy result={componentPolicy} />
      </section>
      <section>
        <h3>Assigned release policies</h3>
        {policies.error && <p>Policy details · {policies.error}</p>}
        {audiences?.map((row) => {
          const policy = row.policy && currentPolicy(heads, row.policy);
          return (
            <div className="forge-release-order-row" key={JSON.stringify([row.name, row.policy?.resource])}>
              <strong>{row.priority}</strong>
              <div>
                {row.name} · v{row.version}
                {row.selected ? ' · Selected' : ''}
                <div>{row.public ? 'Public' : policy?.displayName || 'Policy details unavailable'}</div>
                <PolicyRules policy={policy} />
              </div>
            </div>
          );
        })}
        {!audiences?.length && (
          <p>{audiences ? 'No active assignments.' : releases.error || 'Unavailable'}</p>
        )}
      </section>
    </div>
  );
}
export function ComponentAccess({ api, report, version, onClose }) {
  const [reload, setReload] = useState(0);
  const namespace = report.namespace || api.namespaceName;
  return (
    <ListPageDrawer
      isOpen
      title={'Effective access · ' + (report.title || report.id)}
      onClose={onClose}
      size={listPageDrawerSizes.wide}
    >
      <ListPageDrawerBody>
        {namespace && api.namespaceId ? (
          <AccessBody
            key={JSON.stringify([api.namespaceId, namespace, report.id, version, reload])}
            api={api}
            namespace={namespace}
            id={report.id}
            version={version}
          />
        ) : (
          <p>Choose a namespace to inspect access.</p>
        )}
      </ListPageDrawerBody>
      <ListPageDrawerFooter
        actions={
          <>
            <Button variant="ghost" onClick={() => setReload((n) => n + 1)}>
              Refresh
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </>
        }
      />
    </ListPageDrawer>
  );
}
