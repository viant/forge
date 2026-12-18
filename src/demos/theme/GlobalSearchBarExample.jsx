import React, {useState} from 'react';
import GlobalSearchBar from '../../components/GlobalSearchBar.jsx';
import Typography from '../../components/Typography.jsx';

// Synthetic catalog records exercise grouping independently of any consuming app.
const collections = [
    {id: 'projects', label: 'Projects', results: [{id: 'P-101', identifier: 'P-101', label: 'Field notes'}]},
    {id: 'documents', label: 'Documents', results: [
        {id: 'D-201', identifier: 'D-201', label: 'Field research summary'},
        {id: 'D-202', identifier: 'D-202', label: 'Launch checklist'},
    ]},
    {id: 'people', label: 'People', results: [{id: 'U-301', identifier: 'U-301', label: 'River Chen'}]},
];

export default function GlobalSearchBarExample({state}) {
    const [query, setQuery] = useState(state === 'Results' ? 'Field' : state === 'No matches' ? 'archive' : '');
    const [category, setCategory] = useState('all');
    const [opened, setOpened] = useState(null);
    const [retried, setRetried] = useState(false);
    const matches = collections.map(group => ({
        ...group,
        results: query.trim() ? group.results.filter(result =>
            [result.label, result.identifier].some(value => value.toLowerCase().includes(query.trim().toLowerCase()))) : [],
    }));
    const categories = [{id: 'all', label: 'All', count: matches.reduce((count, group) => count + group.results.length, 0)},
        ...matches.map(group => ({id: group.id, label: group.label, count: group.results.length}))];
    const visible = matches.filter(group => group.results.length && (category === 'all' || category === group.id));
    const status = state === 'Loading' ? 'loading' : state === 'Error' && !retried ? 'error' : query.trim() ? 'ready' : 'idle';
    const message = status === 'loading' ? 'Searching…' : status === 'error' ? 'Search results could not be loaded.'
        : status === 'idle' ? 'No recent items.' : visible.length === 0 ? 'No results match your search.' : '';
    return <div className="catalog-full" data-catalog-text-input-state={state === 'Hover' ? 'hover' : undefined}>
        <GlobalSearchBar placeholder="Search projects, documents, and people" query={query} categories={categories}
            category={category} groups={status === 'ready' ? visible : []} status={status} message={message}
            disabled={state === 'Disabled'} onQueryChange={value => {setQuery(value);setCategory('all');}}
            onCategoryChange={setCategory} onSelectResult={(_, result) => setOpened(result)}
            onRetry={() => setRetried(true)}/>
        {opened && <Typography as="p" typeRole="body" role="status">Opened {opened.label}</Typography>}
    </div>;
}
