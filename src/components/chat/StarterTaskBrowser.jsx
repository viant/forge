import React, {useEffect, useId, useMemo, useRef, useState} from 'react';
import {Tab, Tabs} from '@blueprintjs/core';
import {TextInput} from '../../packs/blueprint/index.jsx';
import Button from '../Button.jsx';
import CountBadge from '../CountBadge.jsx';
import EmptyState from '../EmptyState.jsx';
import Icon from '../Icon.jsx';
import List, {ListItem} from '../content/List.jsx';
import Typography, {typographyProps} from '../Typography.jsx';
import './documentChat.css';

export default function StarterTaskBrowser({tasks = [], categories = [], onSelect, initialLibrary = false, library: controlledLibrary, onLibraryChange, assistantName = 'your assistant'}) {
    const [localLibrary, setLocalLibrary] = useState(initialLibrary);
    const library = controlledLibrary ?? localLibrary;
    const setLibrary = value => {const next = typeof value === 'function' ? value(library) : value; setLocalLibrary(next); onLibraryChange?.(next);};
    const browserRef = useRef(null), previousLibrary = useRef(library);
    useEffect(() => {if (previousLibrary.current === library) return; previousLibrary.current = library; browserRef.current?.querySelector(library ? 'h1' : '.forge-task-browse')?.focus({preventScroll: true});}, [library]);
    const [category, setCategory] = useState('');
    const [search, setSearch] = useState('');
    const searchRef = useRef(null);
    const tabBase = useId().replace(/:/g, '');
    const {groups, membership, members, uncategorized} = useMemo(() => {
        const matchesDeclared = (task, group) => task.categoryId === group.id && (!task.agentId || !group.agentId || task.agentId === group.agentId);
        const groups = categories.filter(group => tasks.some(task => matchesDeclared(task, group)));
        const membership = new Map(), members = new Map(groups.map(group => [group, []]));
        const loose = [];
        for (const task of tasks) {
            const matching = groups.filter(group => matchesDeclared(task, group));
            membership.set(task, matching);
            for (const group of matching) members.get(group).push(task);
            if (!matching.length) loose.push(task);
        }
        // Match the existing task grid: undeclared categories remain findable
        // beside authored groups, rather than disappearing from the library.
        const uncategorized = groups.length && loose.length ? {id: '__more__', title: 'More'} : null;
        if (uncategorized) {
            groups.push(uncategorized);
            members.set(uncategorized, loose);
            for (const task of loose) membership.get(task).push(uncategorized);
        }
        return {groups, membership, members, uncategorized};
    }, [tasks, categories]);
    const matches = (task, group) => membership.get(task)?.includes(group) || false;
    const key = group => group === uncategorized ? '__more__' : `${group.agentId || ''}:${group.id}`;
    const active = groups.find(group => key(group) === category);
    const query = search.trim().toLocaleLowerCase();
    const filtered = tasks.filter(task => (!active || matches(task, active)) && (!library || !query ||
        [task.title, task.description, task.resultLabel, ...(membership.get(task) || []).map(group => group.title)].join(' ').toLocaleLowerCase().includes(query)));
    const suggested = groups.length ? groups.map(group => members.get(group)[0]) : tasks.slice(0, 5);
    const visible = library || active ? filtered : [...new Set(suggested)];
    const visibleSet = new Set(visible);
    if (!tasks.length) return null;
    const rows = items => <List>{items.map(task => <ListItem key={`${task.agentId || ''}:${task.id}`} title={task.title} description={task.description || task.agentName || ''} meta={task.resultLabel || undefined} trailingIcon="lucide:arrow-right" onClick={() => onSelect?.(task, {library, category, search})}/>)}</List>;
    return <section className={`forge-task-browser${library ? ' is-library' : ''}`} ref={browserRef} aria-label="Starter tasks" data-testid="chat-starter-tasks">
        {library ? <>
            <Button className="forge-task-back" variant="ghost" icon="lucide:arrow-left" onClick={() => {setLibrary(false); setCategory(''); setSearch('');}}>New Chat</Button>
            <Typography as="h1" typeRole="display" tabIndex={-1}>All tasks</Typography>
            <Typography className="forge-task-intro" as="p" typeRole="body">Explore what {assistantName || 'your assistant'} can help you do. Choose a task to review the details and get started.</Typography>
        </> : <div className="forge-task-heading">
            <Typography as="h2" typeRole="section">Start with a task</Typography>
            <Button className="forge-task-browse" variant="ghost" {...typographyProps('small')} onClick={() => {setLibrary(true); setCategory(''); setSearch('');}}>Browse all {tasks.length} tasks<Icon name="lucide:arrow-right"/></Button>
        </div>}
        {library ? <TextInput
            inputRef={searchRef}
            className="forge-task-search"
            data-forge-part="input"
            {...typographyProps('body')}
            type="search"
            aria-label="Search tasks"
            placeholder="Search tasks"
            value={search}
            onChange={setSearch}
            leftIcon={<Icon name="lucide:search" className="bp6-icon"/>}
        /> : null}
        <Tabs id={`${tabBase}-tasks`} className="forge-task-filters forge-form-panel-tabs forge-form-panel-tabs--contained forge-form-panel-tabs--badges forge-form-panel-tabs--content" selectedTabId={active ? `${tabBase}-category-${key(active)}` : `${tabBase}-${library ? 'all' : 'suggested'}`} onChange={id => setCategory(id === `${tabBase}-all` || id === `${tabBase}-suggested` ? '' : id.slice(`${tabBase}-category-`.length))} animate={false} renderActiveTabPanelOnly>
            {[{id: `${tabBase}-${library ? 'all' : 'suggested'}`, title: library ? <span className="forge-form-panel-tab-title">All tasks <CountBadge count={tasks.length}/></span> : 'Suggested'}, ...groups.map(group => ({id: `${tabBase}-category-${key(group)}`, title: <span className="forge-form-panel-tab-title">{group.title}<CountBadge count={members.get(group).length}/></span>}))].map(tab => <Tab key={tab.id} id={tab.id} title={tab.title} panelClassName="forge-form-panel-tabs__panel" panel={<>
                {library || active ? (active?.description ? <Typography as="p" className="forge-task-note" typeRole="small">{active.description}</Typography> : null) : <Typography as="p" className="forge-task-note" typeRole="small">A few ways to get started, one from each category.</Typography>}
                {library ? <Typography as="p" className="forge-task-status" typeRole="small" role="status">{`${visible.length} ${visible.length === 1 ? 'task' : 'tasks'}`}</Typography> : null}
                {library && !active && groups.length ? groups.map(group => {
                    const items = members.get(group).filter(task => visibleSet.has(task));
                    return items.length ? <section className="forge-task-group" key={key(group)}><Typography as="h2" typeRole="section">{group.title}</Typography>{rows(items)}</section> : null;
                }) : rows(visible)}
                {!visible.length ? <EmptyState className="forge-task-empty" icon="lucide:search" title="No tasks match your search" description="Try another term or category." actionLabel="Show all tasks" onAction={() => {setSearch(''); setCategory(''); searchRef.current?.focus();}}/> : null}
            </>}/>)}
        </Tabs>
    </section>;
}
