import React, {useEffect, useId, useRef, useState} from 'react';
import {Tab, Tabs} from '@blueprintjs/core';
import {TextInput} from '../packs/blueprint/index.jsx';
import Button from './Button.jsx';
import Popover from './Popover.jsx';
import {ForgeThemeBoundary} from './ThemeBoundary.jsx';
import Typography, {typographyProps} from './Typography.jsx';
import './globalSearchBar.css';

const markSearchPanelSide = {
    name: 'forgeGlobalSearchPanelSide',
    enabled: true,
    phase: 'write',
    fn: ({state: {placement, elements: {reference}}}) => {
        reference.dataset.searchPanelSide = placement.split('-')[0];
    },
    effect: ({state: {elements: {reference}}}) => () => { delete reference.dataset.searchPanelSide; },
};

function SearchResults({groups, status, message, onSelectResult, onShowMore, onRetry}) {
    const canRetry = status === 'error' && !!onRetry;
    return <div className="forge-global-search-results" aria-label="Search results" aria-busy={status === 'loading'}>
        {(message || canRetry) && <div className="forge-global-search-feedback">
            {message && <Typography as="p" typeRole="body" role="status" className="forge-global-search-message">{message}</Typography>}
            {canRetry && <Button variant="link" size="compact" onClick={onRetry}>Retry search</Button>}
        </div>}
        {groups.map(group => <section key={group.id} aria-label={group.label}>
            <Typography as="h3" typeRole="label" className="forge-global-search-result-heading">{group.label}</Typography>
            <ul>
                {group.results.map(result => <li key={result.id}>
                    <Button variant="ghost" size="compact" className="forge-global-search-result" data-forge-menu-option=""
                        disabled={result.disabled} onClick={() => onSelectResult(group.id, result)}>
                        {result.identifier != null && <span {...typographyProps('metadata')} className="forge-global-search-identifier">{result.identifier}</span>}
                        <Typography as="span" typeRole="body" className="forge-global-search-result-label">{result.label}</Typography>
                    </Button>
                </li>)}
            </ul>
            {group.hasMore && onShowMore && <Button variant="ghost" size="compact" className="forge-global-search-more"
                onClick={() => onShowMore(group.id)}>Show more {group.label}</Button>}
        </section>)}
    </div>;
}

/** The host supplies the query, authorized results and their navigation callbacks. */
export default function GlobalSearchBar({
    label = 'Global Search', placeholder = 'Search', query = '', onQueryChange, onSubmit,
    categories, category, onCategoryChange, groups = [], onSelectResult, onShowMore,
    status = 'idle', message, onRetry, maxLength, disabled = false,
}) {
    const id = useId();
    const panelId = `${id}-results`;
    const [open, setOpen] = useState(false);
    const [inlineSize, setInlineSize] = useState(0);
    const anchorRef = useRef(null);
    const panelRef = useRef(null);
    const inputRef = useRef(null);
    const restoringFocus = useRef(false);
    const expanded = open && !disabled;
    const selectedCategory = categories.some(item => item.id === category) ? category : categories[0]?.id;

    useEffect(() => {
        const anchor = anchorRef.current;
        if (!anchor) return undefined;
        const measure = () => setInlineSize(anchor.getBoundingClientRect().width);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(anchor);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (disabled) setOpen(false);
    }, [disabled]);

    function showPanel() {
        if (!disabled && !restoringFocus.current) setOpen(true);
    }

    function handleEscape(event) {
        if (event.key !== 'Escape' || !expanded) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        restoringFocus.current = true;
        inputRef.current?.focus();
        restoringFocus.current = false;
    }

    function handleInputKey(event) {
        if (event.nativeEvent?.isComposing || event.defaultPrevented) return;
        if (event.key === 'ArrowDown' && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            showPanel();
            requestAnimationFrame(() => panelRef.current?.querySelector('[role="tab"][aria-selected="true"]')?.focus());
        } else if (event.key === 'Enter' && onSubmit) {
            event.preventDefault();
            onSubmit(query);
        } else {
            handleEscape(event);
        }
    }

    async function chooseResult(groupId, result) {
        try {
            if (await onSelectResult(groupId, result) !== false) setOpen(false);
        } catch (error) {
            console.error('Unable to open search result', error);
        }
    }

    const results = <SearchResults groups={groups} status={status} message={message}
        onSelectResult={chooseResult} onShowMore={onShowMore} onRetry={onRetry}/>;
    const panel = <div id={panelId} ref={panelRef} role="dialog" aria-label={`${label} results`}
        className="forge-global-search-panel" style={{'--forge-global-search-anchor-width': inlineSize ? `${inlineSize}px` : undefined}}
        onKeyDown={handleEscape}>
        <Tabs id={`${id}-categories`} vertical animate={false} selectedTabId={selectedCategory}
            onChange={onCategoryChange} renderActiveTabPanelOnly>
            {categories.map(item => <Tab key={item.id} id={item.id} data-forge-menu-option=""
                title={<span>{item.label}{item.count != null &&
                    <> <span className="forge-global-search-count">({item.count})</span></>}</span>}
                panel={item.id === selectedCategory ? results : undefined}/>)}
        </Tabs>
    </div>;

    return <div ref={anchorRef} className="forge-global-search" data-search-open={expanded || undefined}>
        <ForgeThemeBoundary presentation="document" windowKey="global-search">
            <Popover minimal placement="bottom-start" popupKind="dialog" isOpen={expanded} disabled={disabled}
                modifiersCustom={[markSearchPanelSide]}
                autoFocus={false} enforceFocus={false} shouldReturnFocusOnClose={false}
                popoverClassName="forge-global-search-popover"
                onInteraction={(next, event) => {
                    if (!next && event?.target && anchorRef.current?.contains(event.target)) return;
                    setOpen(next);
                }}
                renderTarget={({ref, className, tabIndex, isOpen, ...anchorProps}) =>
                    <div {...anchorProps} ref={ref} className={`forge-global-search-field ${className || ''}`}>
                        <TextInput fill type="search" leftIcon="lucide:search" inputRef={inputRef}
                            aria-label={label} aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
                            aria-haspopup="dialog" autoComplete="off" spellCheck={false}
                            placeholder={placeholder} value={query} maxLength={maxLength} disabled={disabled}
                            onFocus={showPanel} onClick={showPanel} onKeyDown={handleInputKey}
                            onChange={value => {onQueryChange(value); showPanel();}}/>
                    </div>}
                content={panel}/>
        </ForgeThemeBoundary>
    </div>;
}
