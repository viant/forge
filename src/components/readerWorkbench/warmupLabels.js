// Only producer provenance establishes an inline policy. Older evidence may
// omit provenance, and connectorName describes an override, not resolution.
export const warmupPolicyLabel = target => target.policyName || (target.origin === 'inline' ? 'Inline plan' : target.policyRef || 'Not supplied');
export const warmupPolicyReference = target => target.policyRef || (target.origin === 'inline' ? null : 'Not supplied');
