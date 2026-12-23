import React, { useState } from 'react';
import Button from '../Button.jsx';
import SelectControl from '../SelectControl.jsx';
import ListPageDrawer, {
  ListPageDrawerBody,
  ListPageDrawerFooter,
  listPageDrawerSizes,
} from '../table/ListPageDrawer.jsx';
import { movePlan, releaseArtifactID, releaseName } from './releaseAssignments.js';
import { PolicyRules, currentPolicy, priorityConflict } from './ReleasePolicies.jsx';

export default function ReleaseMove({ source, targets, root, heads, others, busy, onConfirm, onClose }) {
  const [targetName, setTargetName] = useState('');
  const target = targets.find((item) => releaseName(item) === targetName);
  const replaced = target?.bundle?.roots?.find((item) => releaseArtifactID(item) === releaseArtifactID(root));
  let plan, problem;
  if (target)
    try {
      const id = releaseArtifactID(root);
      const competing = (others.get(id) || []).filter(({ channel }) => channel !== target);
      const conflict = priorityConflict(
        [root],
        new Map([[id, competing]]),
        heads,
        target.policies,
        target.public
      );
      if (conflict) {
        problem =
          'Priority ' +
          conflict.rank +
          ' conflicts with ' +
          conflict.channel +
          '. Change the priority before moving this revision.';
      } else {
        plan = movePlan(source, target, root);
      }
    } catch (error) {
      problem = error.message;
    }
  return (
    <ListPageDrawer
      title="Move revision"
      isOpen
      size={listPageDrawerSizes.medium}
      isCloseButtonShown={!busy}
      onClose={busy ? undefined : onClose}
    >
      <ListPageDrawerBody>
        <div className="forge-release-policy-edit">
          <strong>
            {root.title || root.uri} · v{root.version}
          </strong>
          <p>Move this exact revision from {releaseName(source)}. Other resources stay in place.</p>
          <label>
            Destination
            <SelectControl
              disabled={busy}
              value={targetName}
              onChange={(event) => setTargetName(event.target.value)}
            >
              <option value="">Choose release</option>
              {targets.map((t) => (
                <option key={releaseName(t)} value={releaseName(t)}>
                  {releaseName(t)} · {t.releaseStatus}
                </option>
              ))}
            </SelectControl>
          </label>
          {target?.policies?.map((ref) => {
            const policy = currentPolicy(heads, ref);
            return (
              <div key={ref.resource.id}>
                {policy?.displayName || 'Audience details unavailable'}
                <PolicyRules policy={policy} />
              </div>
            );
          })}
          {problem && <p role="alert">{problem}</p>}
          {plan && (
            <div role="status">
              <p>
                {replaced
                  ? 'Replaces v' + replaced.version + ' in ' + targetName + '.'
                  : 'Adds v' + root.version + ' to ' + targetName + '.'}{' '}
                No content revision will be created.
              </p>
              {plan.some((item) => item.inactive) && (
                <p>{releaseName(source)} will be inactive. Its roles and priority are retained.</p>
              )}
              <p>
                The destination is confirmed first. If removal fails, the revision may remain in both
                releases.
              </p>
            </div>
          )}
        </div>
      </ListPageDrawerBody>
      <ListPageDrawerFooter
        actions={
          <>
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} disabled={!plan || busy} onClick={() => onConfirm(plan)}>
              Move revision
            </Button>
          </>
        }
      />
    </ListPageDrawer>
  );
}
