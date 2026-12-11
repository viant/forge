import React from 'react';
import Typography from '../Typography.jsx';
import Icon from '../Icon.jsx';
import {Callout, Tag} from '@blueprintjs/core';
import Button from '../Button.jsx';
import {useSignals} from '@preact/signals-react/runtime';
import {resolveSelector} from '../../utils/selector.js';
import './WorkspaceSummary.css';

// Collection presentation only: the window owns discovery, commands and routing.
export default function WorkspaceSummary({container, context}) {
  useSignals();
  const spec = container.workspaceSummary || {};
  const scoped = ref => ref ? context.Context(ref) : context;
  const invoke = (action, item, ref) => scoped(ref).lookupHandler?.(action.handler)?.({context:scoped(ref), action, item});
  const actionButton = action => <Button key={action.id} icon={action.icon || undefined} variant={action.intent==='primary'?'primary':action.intent==='danger'?'danger':'secondary'} onClick={() => invoke(action)}>{action.label}</Button>;
  const state = scoped(spec.stateDataSourceRef)?.signals?.form?.value || {};
  const title=spec.titleField?resolveSelector(state,spec.titleField)||spec.title:spec.title;
  const description=spec.descriptionField?resolveSelector(state,spec.descriptionField)||spec.description:spec.description;
  return <section className={`forge-workspace-summary${spec.appearance==='empty'?' is-empty':''}`} data-forge-primitive="workspaceSummary" aria-label={title || container.title || undefined}>
    {(title || description || spec.actions?.length > 0) && <header className="forge-workspace-summary__header"><div>{title && <Typography as="h1" typeRole="title">{title}</Typography>}{description && <Typography as="p" typeRole="body">{description}</Typography>}</div><div className="forge-workspace-summary__actions">{(spec.actions || []).map(actionButton)}</div></header>}
    {state[spec.errorField] && <Callout intent="warning" role="alert" icon={<Icon name={"lucide:triangle-alert"} className="bp6-icon"/>}>{state[spec.errorField]}</Callout>}
    <div className="forge-workspace-summary__sections">{(spec.sections || []).map(section => {
      const rows = scoped(section.dataSourceRef)?.signals?.collection?.value || [];
      return <section key={section.id} className={`forge-workspace-summary__section${section.fullWidth ? ' is-full-width' : ''}`} aria-labelledby={`${container.id}-${section.id}`}>
        <div className="forge-workspace-summary__section-heading"><h2 id={`${container.id}-${section.id}`}>{section.title}</h2>{section.action && actionButton(section.action)}</div>
        <div className="forge-workspace-summary__list">{rows.length ? rows.map((row,index) => {
          const value = field => field ? resolveSelector(row, field) : undefined;
          const status = value(section.statusField);
          const statusSpec = section.statuses?.[status] || {};
          const date = value(section.dateField);
          const parsed = date && new Date(date);
          const dateLabel = date ? (Number.isNaN(parsed.valueOf()) ? String(date) : new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(parsed)) : '';
          const content = <>{status && section.statusFirst && <Tag minimal intent={statusSpec.intent} icon={statusSpec.icon ? <Icon name={statusSpec.icon}/> : undefined}>{status}</Tag>}<span className="forge-workspace-summary__identity"><strong>{value(section.labelField)}</strong><small>{(section.detailFields || []).map(value).filter(Boolean).join(' · ')}</small></span>{status && !section.statusFirst && <Tag minimal intent={statusSpec.intent} icon={statusSpec.icon ? <Icon name={statusSpec.icon}/> : undefined}>{status}</Tag>}{dateLabel && <time dateTime={String(date)}>{dateLabel}</time>}{section.handler && <Icon name="lucide:chevron-right"/>}</>;
          return section.handler ? <button type="button" key={row.id || index} onClick={() => invoke(section,row,section.dataSourceRef)}>{content}</button> : <div className="forge-workspace-summary__row" key={row.id || index}>{content}</div>;
        }) : <p className="forge-workspace-summary__empty">{section.emptyText || 'No records.'}</p>}</div>
      </section>;
    })}</div>
  </section>;
}
