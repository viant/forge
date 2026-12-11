import React, {useId} from 'react';
import {Spinner} from '@blueprintjs/core';
import Button from './Button.jsx';
import Icon from './Icon.jsx';
import Typography from './Typography.jsx';
import './accessPage.css';

/** Shared entry/recovery presentation. The host owns identity and navigation. */
export default function AccessPage({brand, title, description, note, error, busy,
  actionLabel, onAction, action, children, className = ''}) {
  const titleId = useId();
  return <main className={['forge-access-page', className].filter(Boolean).join(' ')}>
    {brand ? <header className="forge-access-page__brand">{brand}</header> : null}
    <div className="forge-access-page__stage">
      <section className="forge-access-page__content" aria-labelledby={titleId}>
        {busy || error ? <div className="forge-access-page__icon" aria-hidden="true">
          {busy ? <Spinner size={22}/> : <Icon name="lucide:shield-alert"/>}
        </div> : null}
        <Typography as="h1" typeRole="display" id={titleId}>{title}</Typography>
        {description ? <Typography as="p" typeRole="body" className="forge-access-page__description">{description}</Typography> : null}
        {action || actionLabel ? <div className="forge-access-page__action">
          {action || <Button variant="primary" onClick={onAction}>{actionLabel}</Button>}
        </div> : null}
        {note ? <Typography as="p" typeRole="small" className="forge-access-page__note" role={busy ? 'status' : undefined}>{note}</Typography> : null}
        {error ? <Typography as="p" typeRole="small" className="forge-access-page__detail" role="alert">{error}</Typography> : null}
        {children}
      </section>
    </div>
  </main>;
}
