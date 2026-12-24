import { describePolicy } from './resourcePolicyReview.js';
import { releaseName, releaseArtifactID, releaseRootID } from './releaseAssignments.js';

// A channel stores a reviewed reference. The producer projects the current
// named head, which may be newer. Never infer policy membership from a label.
export function policyKey({ resource: r }) {
  return JSON.stringify([r?.tenant, r?.kind, r?.id, r?.version]);
}
export const policyLabel = (policy) =>
  policy?.displayName || policy?.name || policy?.resource?.id || 'Policy';
export function policyHeads(policies) {
  return new Map(policies.map((p) => [policyKey(p), p]));
}
export function currentPolicy(heads, reference) {
  const head = heads.get(policyKey(reference));
  return head?.revision >= reference.revision ? head : undefined;
}
export const action = (p, name) => p?.policies?.[name] ?? p?.policies?.['*'];
export const priorityOf = (p) => (action(p, 'execute') ? action(p, 'execute').priority ?? 0 : undefined);
export function roleNames(rule) {
  if (rule?.kind === 'role' && rule.value) return [rule.value];
  if (
    ['any', 'all'].includes(rule?.kind) &&
    rule.rules?.length &&
    rule.rules.every((r) => r.kind === 'role' && r.value)
  )
    return rule.rules.map((r) => r.value);
  return null;
}
export function ruleText(p) {
  if (!p) return 'Unavailable';
  const roles = p.mode === 'protected' && roleNames(p.rule);
  const text = roles
    ? roles.join(p.rule.kind === 'all' ? ' AND ' : ' OR ') +
      (p.entityType ? ' · ' + p.entityType + ' scope' : '')
    : describePolicy(p);
  return text + (p.requiredScopes?.length ? ' · Required scopes ' + p.requiredScopes.join(', ') : '');
}
export function rankedAudiences(channels, heads) {
  return channels
    .flatMap((channel) =>
      channel.public
        ? [{ channel, priority: 0 }]
        : (channel.policies || []).map((ref) => {
            const policy = currentPolicy(heads, ref);
            return { channel, policy, ref, priority: priorityOf(policy) };
          })
    )
    .sort((a, b) => (b.priority ?? -Infinity) - (a.priority ?? -Infinity));
}

// Review only. Never make access decisions here. Distinct role names may
// overlap on the same identity; flag that case even when the groups differ.
// Distinct single-subject rules cannot overlap. Do not extend that
// inference to role names, group membership or compound policy conditions.
export function conflictsAtPriority(left, right) {
  const rank = priorityOf(left);
  if (!Number.isSafeInteger(rank) || rank !== priorityOf(right)) return false;
  const a = action(left, 'execute').rule,
    b = action(right, 'execute').rule;
  return !(a?.kind === 'subject' && b?.kind === 'subject' && a.value && b.value && a.value !== b.value);
}

function declarations(heads, refs, open) {
  return open
    ? [{ policies: { execute: { priority: 0 } } }]
    : refs?.map((ref) => currentPolicy(heads, ref)).filter(Boolean) || [];
}
// One entry per competing channel, even if thousands of selected roots
// overlap. Rebuild on inventory or content changes, never on a form keystroke.
export function releaseConflicts(roots, others, heads) {
  const seen = new Set();
  const priorities = new Map();
  for (const root of roots) {
    for (const { channel, root: existing } of others.get(releaseArtifactID(root)) || []) {
      if (seen.has(channel) || releaseRootID(root) === releaseRootID(existing)) continue;
      seen.add(channel);
      for (const policy of declarations(heads, channel.policies, channel.public)) {
        const rank = priorityOf(policy);
        if (!Number.isSafeInteger(rank)) continue;
        if (!priorities.has(rank)) priorities.set(rank, []);
        priorities
          .get(rank)
          .push({ policy, channel: releaseName(channel), resource: root.title || root.uri });
      }
    }
  }
  const check = (policies) => {
    for (const policy of policies) {
      const rank = priorityOf(policy);
      const conflict = priorities.get(rank)?.find((other) => conflictsAtPriority(policy, other.policy));
      if (conflict) return { rank, channel: conflict.channel, resource: conflict.resource };
    }
    return null;
  };
  return {
    assignment: (refs, open) => check(declarations(heads, refs, open)),
    draft: (policy) => check([policy]),
  };
}

export function priorityConflict(roots, others, heads, policies, isPublic) {
  return releaseConflicts(roots, others, heads).assignment(policies, isPublic);
}

// A reusable role policy can be copied only if all of its actions have
// the same, unqualified role rule. All other rules stay in Security.
export function simpleRule(policy) {
  const execute = action(policy, 'execute');
  if (!execute?.rule) return null;
  const expected = JSON.stringify(execute.rule);
  for (const [key, p] of Object.entries(policy.policies)) {
    if (
      !['*', 'discover', 'describe', 'execute', 'open'].includes(key) ||
      p.mode !== 'protected' ||
      Object.keys(p).some((k) => !['mode', 'priority', 'rule'].includes(k)) ||
      JSON.stringify(p.rule) !== expected
    )
      return null;
  }
  return execute.rule;
}
export function simpleRoles(policy) {
  const rule = simpleRule(policy);
  const roles = roleNames(rule);
  return roles && !roles.includes('*') ? { roles, all: rule.kind === 'all' } : null;
}

export function buildPolicy(roles, all, priority) {
  const rules = roles.map((value) => ({ kind: 'role', value }));
  const rule = rules.length === 1 ? rules[0] : { kind: all ? 'all' : 'any', rules };
  const audience = { mode: 'protected', rule };
  return {
    policies: { discover: audience, describe: audience, open: audience, execute: { ...audience, priority } },
  };
}
