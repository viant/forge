import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import fs from 'node:fs';
import List, {ListItem} from './List.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let host, root;
beforeEach(() => {host = document.createElement('div'); document.body.append(host); root = createRoot(host);});
afterEach(async () => {await act(async () => root.unmount()); host.remove();});
const render = value => act(async () => root.render(value));

describe('shared List', () => {
    it('renders a semantic list of native row controls with title, description, meta and trailing icon', async () => {
        const onSelect = vi.fn();
        await render(<List aria-label="Starter tasks">
            <ListItem title="Choose a report" description="See which reports are available." meta="Inline" trailingIcon="lucide:arrow-right" onClick={onSelect}/>
        </List>);
        const list = host.querySelector('ul.forge-list');
        expect(list.getAttribute('aria-label')).toBe('Starter tasks');
        const button = list.querySelector('li.forge-list-item > button.forge-list-item__row');
        expect(button.getAttribute('type')).toBe('button');
        expect(button.querySelector('.forge-list-item__title').textContent).toBe('Choose a report');
        expect(button.querySelector('.forge-list-item__description').textContent).toBe('See which reports are available.');
        expect(button.querySelector('.forge-list-item__meta').textContent).toBe('Inline');
        expect(button.querySelector('.forge-list-item__trailing .forge-icon')).not.toBeNull();
        await act(async () => button.click());
        expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('renders link rows as anchors without a button type and keeps the href', async () => {
        await render(<List>
            <ListItem as="a" href="/conversation/abc" titleRole="body" title="Recent work" trailing={<span>Today</span>}/>
        </List>);
        const link = host.querySelector('li.forge-list-item > a.forge-list-item__row');
        expect(link.getAttribute('href')).toBe('/conversation/abc');
        expect(link.hasAttribute('type')).toBe(false);
        expect(link.querySelector('.forge-list-item__trailing').textContent).toBe('Today');
    });

    it('draws rows by spacing and hover only, with no separator rules', () => {
        const css = fs.readFileSync('src/components/content/List.css', 'utf8');
        expect(css).not.toMatch(/border(-bottom|-top)?\s*:\s*var\(--forge-border-width[^;]*solid/);
        expect(css).toMatch(/\.forge-list-item__row:focus-visible\s*\{[^}]*outline-offset:\s*var\(--forge-focus-offset,\s*-2px\)/);
    });
});
