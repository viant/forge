import React from 'react';
import Button from './Button.jsx';
import Icon from './Icon.jsx';
import Typography from './Typography.jsx';
import './emptyState.css';

const tones = Object.freeze(['muted', 'danger']);

/**
 * Quiet empty / no-results / failure guidance for content surfaces.
 * Hierarchy: supporting icon → leading title → supporting body → recovery action.
 */
export default function EmptyState({
  icon = 'lucide:file-text',
  title,
  description,
  actionLabel,
  onAction,
  actionVariant = 'ghost',
  actionIcon,
  tone = 'muted',
  className = '',
  children,
}) {
  if (!tones.includes(tone)) throw new Error(`Unsupported EmptyState tone: ${tone}`);
  if (!title) throw new Error('EmptyState requires a title');

  return (
    <section
      className={['forge-empty-state', `forge-empty-state--${tone}`, className].filter(Boolean).join(' ')}
      data-forge-tone={tone}
      aria-label={title}
    >
      <div className="forge-empty-state__icon" aria-hidden="true">
        <Icon name={icon} />
      </div>
      <Typography as="h2" typeRole="heading" className="forge-empty-state__title">
        {title}
      </Typography>
      {description ? (
        <Typography as="p" typeRole="small" className="forge-empty-state__description">
          {description}
        </Typography>
      ) : null}
      {children}
      {actionLabel && typeof onAction === 'function' ? (
        <div className="forge-empty-state__actions">
          <Button variant={actionVariant} icon={actionIcon} onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

export {tones as emptyStateTones};
