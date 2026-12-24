import React from 'react';
import Button from './Button.jsx';
import Icon from './Icon.jsx';
import Typography from './Typography.jsx';
import './emptyState.css';

const tones = Object.freeze(['muted', 'danger']);

/**
 * Quiet empty / no-results / failure guidance for content surfaces.
 * Shared across themes — semantic tokens only; no brand/theme gates.
 * Hierarchy: supporting icon → leading title → supporting body → recovery action.
 */
export default function EmptyState({
  icon = 'lucide:file-text',
  title,
  description,
  kicker,
  actionLabel,
  onAction,
  actionVariant = 'ghost',
  actionIcon,
  action,
  tone = 'muted',
  role,
  className = '',
  style,
  children,
}) {
  if (!tones.includes(tone)) throw new Error(`Unsupported EmptyState tone: ${tone}`);
  if (!title) throw new Error('EmptyState requires a title');

  const resolvedAction = action != null
    ? action
    : (actionLabel && typeof onAction === 'function'
      ? (
        <Button variant={actionVariant} icon={actionIcon} onClick={onAction}>
          {actionLabel}
        </Button>
      )
      : null);

  return (
    <section
      role={role}
      className={['forge-empty-state', `forge-empty-state--${tone}`, className].filter(Boolean).join(' ')}
      data-forge-tone={tone}
      aria-label={title}
      style={style}
    >
      <div className="forge-empty-state__icon" aria-hidden="true">
        <Icon name={icon} />
      </div>
      {kicker ? <div className="forge-empty-state__kicker">{kicker}</div> : null}
      <Typography as="h2" typeRole="heading" className="forge-empty-state__title">
        {title}
      </Typography>
      {description ? (
        <Typography as="p" typeRole="body" className="forge-empty-state__description">
          {description}
        </Typography>
      ) : null}
      {children}
      {resolvedAction ? (
        <div className="forge-empty-state__actions">
          {resolvedAction}
        </div>
      ) : null}
    </section>
  );
}

export {tones as emptyStateTones};
