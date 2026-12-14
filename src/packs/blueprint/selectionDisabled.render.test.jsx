import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import './index.jsx';
import {getWidget} from '../../runtime/widgetRegistry.jsx';

for(const [kind,appearance] of [['checkbox',''],['toggle',''],['radio',''],['radio','segmented']]){
 it(`${kind} ${appearance} blocks changes while disabled or read-only and recovers when enabled`,async()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),change=vi.fn(),Control=getWidget(kind);
  const render=props=>root.render(<Control value={kind==='radio'?'a':false} options={[{value:'a',label:'A'},{value:'b',label:'B'}]} appearance={appearance} onChange={change} {...props}/>);
  const inputs=()=>Array.from(host.querySelectorAll(appearance?'button':'input'));
  try{
   await act(async()=>render({disabled:true}));expect(inputs().length).toBeGreaterThan(0);expect(inputs().every(input=>input.disabled)).toBe(true);
   await act(async()=>inputs().at(-1).click());expect(change).not.toHaveBeenCalled();
   await act(async()=>render({disabled:false,readOnly:true}));expect(inputs().every(input=>input.disabled)).toBe(true);
   await act(async()=>inputs().at(-1).click());expect(change).not.toHaveBeenCalled();
   await act(async()=>render({disabled:false,readOnly:false}));expect(inputs().every(input=>!input.disabled)).toBe(true);
   await act(async()=>inputs().at(-1).click());expect(change).toHaveBeenCalledTimes(1);
  }finally{await act(async()=>root.unmount());host.remove();}
 });
}

const multiselectOptions = [
    {value: 'full', label: 'Full', disabled: true},
    {value: 'selected', label: 'Selected', disabled: true},
    {value: 'open', label: 'Open', icon: 'lucide:radio'},
];

for (const appearance of ['checkboxes', 'pills', undefined]) {
    it(`multiSelect ${appearance || 'dropdown'} blocks disabled additions and allows removal`, async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const host = document.createElement('div');
        document.body.append(host);
        const root = createRoot(host);
        const change = vi.fn();
        const select = vi.fn();
        const MultiSelect = getWidget('multiSelect');
        try {
            await act(async () => root.render(<MultiSelect appearance={appearance} value={['selected']}
                options={multiselectOptions} onChange={change} onItemSelect={select}
                />));
            if (!appearance) {
                const search = host.querySelector('input');
                await act(async () => search.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true})));
            }
            const option = label => appearance === 'pills'
                ? [...host.querySelectorAll('.forge-filter-chips button')].find(node => node.textContent.trim() === label)
                : appearance === 'checkboxes' ? host.querySelector(`[aria-label="${label}"]`)
                : [...document.querySelectorAll('[role=option]')].find(node => node.textContent.trim() === label)?.querySelector('a');
            if (appearance === 'pills') {
                expect(option('Open').querySelector('svg.lucide-radio')?.getAttribute('aria-hidden')).toBe('true');
                expect(option('Selected').getAttribute('aria-pressed')).toBe('true');
            }
            const full = option('Full');
            expect(full).toBeDefined();
            expect(full.disabled || full.getAttribute('aria-disabled') === 'true').toBe(true);
            await act(async () => full.click());
            expect(change).not.toHaveBeenCalled();
            expect(select).not.toHaveBeenCalled();
            await act(async () => option('Selected').click());
            expect(change).toHaveBeenLastCalledWith([]);
            await act(async () => option('Open').click());
            expect(change).toHaveBeenLastCalledWith(['selected', 'open']);
        } finally {
            await act(async () => root.unmount());
            host.remove();
        }
    });
}

for (const appearance of ['', 'segmented']) {
    it(`honors individual radio option conditions in the ${appearance || 'standard'} appearance`, async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const host = document.createElement('div');
        document.body.append(host);
        const root = createRoot(host);
        const Radio = getWidget('radio');
        const change = vi.fn();
        const options = [
            {value: 'a', label: 'Alpha', disabledWhen: {source: 'form', field: 'locked', equals: true}},
            {value: 'b', label: 'Beta'},
            {value: 'c', label: 'Gamma', disabled: true},
        ];
        const render = locked => root.render(<Radio appearance={appearance} value="a" options={options}
            context={{handlers: {dataSource: {peekFormData: () => ({locked})}}}} onChange={change}/>);
        const controls = () => host.querySelectorAll(appearance ? 'button' : 'input[type=radio]');
        try {
            await act(async () => render(true));
            const [alpha, beta, gamma] = controls();
            expect(alpha.disabled).toBe(true);
            expect(appearance ? alpha.getAttribute('aria-pressed') === 'true' : alpha.checked).toBe(true);
            expect(gamma.disabled).toBe(true);
            await act(async () => alpha.click());
            expect(change).not.toHaveBeenCalled();
            await act(async () => beta.click());
            expect(change).toHaveBeenCalledTimes(1);
            await act(async () => render(false));
            expect(controls()[0].disabled).toBe(false);
            expect(controls()[2].disabled).toBe(true);
        } finally {
            await act(async () => root.unmount());
            host.remove();
        }
    });
}

it('removes the clicked multi-select value when tag order differs from stored order', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const change = vi.fn();
    const MultiSelect = getWidget('multiSelect');
    const options = [
        {value: 'a', label: 'First'},
        {value: 'b', label: 'Second'},
        {value: 'c', label: 'Third'},
    ];
    try {
        await act(async () => root.render(<MultiSelect options={options}
            value={['c', 'a', 'b']} onChange={change}/>));
        const second = [...host.querySelectorAll('button[aria-label="Remove tag"]')]
            .find(button => button.closest('[data-tag-index]')?.textContent === 'Second');
        expect(second).toBeTruthy();
        await act(async () => second.click());
        expect(change.mock.calls).toEqual([[['c', 'a']]]);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});
