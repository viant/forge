import StudioIcon from './Icon.jsx';
import React from 'react';
import {Card, Collapse, Icon} from '@blueprintjs/core';
import Typography from './Typography.jsx';
import './AccessibleSection.css';
import {DocumentPresentationContext} from './documentPresentation.js';

export default function AccessibleSection({title = '', subtitle = '', icon, rightElement, compact = false, collapsible = true, collapseProps = {}, appearance, actions, children, className = '', ...cardProps}) {
    const inheritedDocumentPresentation = React.useContext(DocumentPresentationContext);
    const documentPresentation = appearance === 'document' || inheritedDocumentPresentation;
    const generatedId = React.useId().replace(/:/g, '');
    const contentId = `forge-section-${generatedId}`;
    const titleId = `${contentId}-title`;
    const content = <div data-forge-part="section-content" id={contentId} style={{display: 'flex', flexDirection: 'column', flex: '1 1 auto', minWidth: 0, minHeight: 0}}>{children}</div>;
    const controlled = typeof collapseProps?.isOpen === 'boolean';
    const [localOpen, setLocalOpen] = React.useState(collapseProps?.defaultIsOpen !== false);
    const isOpen = !collapsible || (controlled ? collapseProps.isOpen : localOpen);
    const collapseLabel = `${isOpen ? 'Collapse' : 'Expand'} ${typeof title === 'string' && title.trim() ? title : 'section'}`;
    const toggle = () => {
        if (!controlled) setLocalOpen((current) => !current);
        collapseProps?.onToggle?.();
    };
    const safeCardProps = {...cardProps};
    delete safeCardProps.collapsible;
    delete safeCardProps.persistState;
    delete safeCardProps.stateKey;
    delete safeCardProps.properties;
    const {isOpen: _isOpen, defaultIsOpen: _defaultIsOpen, onToggle: _onToggle, ...collapseRest} = collapseProps || {};
    return (
        <Card {...safeCardProps} data-forge-appearance={appearance} data-forge-component="section" data-forge-state={collapsible ? (isOpen ? 'open' : 'closed') : 'static'} aria-labelledby={title ? titleId : undefined} className={`forge-section bp6-section${compact ? ' bp6-compact' : ''}${!isOpen ? ' bp6-section-collapsed' : ''}${className ? ` ${className}` : ''}`}>
            {title ? <div data-forge-part="section-header" data-forge-state={collapsible ? (isOpen ? 'open' : 'closed') : 'static'} aria-expanded={collapsible ? isOpen : undefined} aria-controls={collapsible ? contentId : undefined} className={`forge-section bp6-section-header${collapsible ? ' bp6-interactive' : ''}`} onClick={collapsible ? toggle : undefined}>
                <div className="bp6-section-header-left">
                    {icon ? <Icon icon={<StudioIcon name={icon} className={["bp6-icon",("bp6-text-muted")].filter(Boolean).join(" ")}/>} aria-hidden="true" className="bp6-text-muted"/> : null}
                    <div>
                        {documentPresentation ? <Typography as="h3" typeRole="section" id={titleId} data-forge-part="section-title" className="bp6-heading bp6-section-header-title">{title}</Typography> : <h6 id={titleId} data-forge-part="section-title" className="bp6-heading bp6-section-header-title">{title}</h6>}
                        {subtitle ? <div className="bp6-text-muted bp6-section-header-sub-title">{subtitle}</div> : null}
                    </div>
                </div>
                {rightElement || collapsible ? <div className="bp6-section-header-right">
                    {rightElement}
                    {collapsible ? <button type="button" className="bp6-button bp6-minimal bp6-small bp6-section-header-collapse-caret"
                        aria-expanded={isOpen} aria-controls={contentId} aria-label={collapseLabel}
                        onClick={(event) => { event.stopPropagation(); toggle(); }}>
                        <Icon icon={<StudioIcon name={isOpen ? 'chevron-up' : 'chevron-down'} className="bp6-icon"/>} aria-hidden="true"/>
                    </button> : null}
                </div> : null}
            </div> : null}
            {collapsible ? <Collapse {...collapseRest} isOpen={isOpen} keepChildrenMounted={collapseProps?.keepChildrenMounted === true}>
                {content}
            </Collapse> : content}
            {actions ? <div data-forge-part="section-actions">{actions}</div> : null}
        </Card>
    );
}
