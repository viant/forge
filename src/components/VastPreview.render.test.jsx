// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import MediaPreview from './MediaPreview.jsx';
import { normalizeMediaPreview } from './mediaPreview.js';
import { resolveVastPreview } from './vastPreview.js';

// Synthetic documents. No network, campaign data or playback service is used.
const xml = `<VAST version="3.0"><Ad><InLine><Creatives>
    <Creative><Linear><MediaFiles>
      <MediaFile type="video/mp4">https://example.test/demo.mp4</MediaFile>
      <MediaFile type="audio/mpeg">https://example.test/demo.mp3</MediaFile>
      <MediaFile type="video/mp4">javascript:ignored</MediaFile>
    </MediaFiles></Linear></Creative>
    <Creative><CompanionAds>
      <Companion><StaticResource creativeType="image/png">https://example.test/small.png</StaticResource></Companion>
      <Companion><HTMLResource><![CDATA[<b>Caption</b>]]></HTMLResource></Companion>
      <Companion><IFrameResource>https://example.test/preview</IFrameResource></Companion>
    </CompanionAds></Creative>
  </Creatives></InLine></Ad></VAST>`;
const wrap = (url) => `<VAST><Ad><Wrapper><VASTAdTagURI>${url}</VASTAdTagURI></Wrapper></Ad></VAST>`;
const resolve = (value, controller = new AbortController()) =>
    resolveVastPreview(normalizeMediaPreview({ kind: 'vast', mediaType: 'video', ...value }), controller.signal);

afterEach(() => vi.unstubAllGlobals());

it('acknowledges a wrapper warning once per preview, including retry, replay and a source change', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('unavailable'))
        .mockImplementation(async () => new Response(xml));
    vi.stubGlobal('fetch', fetch);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const warning = 'Check the corrected URL before use.';
    const render = (url, identity = 'one') => act(async () => root.render(
        <MediaPreview value={{ kind: 'vast', identity, mediaType: 'video', url, playbackWarning: warning }} />
    ));
    const alert = () => document.querySelector('[role="alertdialog"]');
    const confirm = async () => {
        expect(alert()?.textContent).toContain(warning);
        const ok = [...alert().querySelectorAll('button')].find(button => button.textContent.trim() === 'OK');
        await act(async () => ok.click());
        await vi.waitFor(() => expect(alert()).toBeNull());
    };
    const url = 'https://example.test/one.xml';
    try {
        await render(url);
        await confirm();
        await act(async () => host.querySelector('[role="alert"] button').click());
        expect(fetch).toHaveBeenCalledTimes(2);
        const player = host.querySelector('video');
        await act(async () => player.dispatchEvent(new Event('ended', { bubbles: true })));
        await render(url);
        expect(alert()).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(2);
        await render('https://example.test/two.xml');
        await confirm();
        await render('https://example.test/two.xml', 'two');
        await confirm();
        expect(fetch).toHaveBeenCalledTimes(4);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

it('keeps Source navigation separate from playback and clears it on identity changes', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const fetch = vi.fn().mockResolvedValue(new Response(xml));
    vi.stubGlobal('fetch', fetch);
    const host = document.createElement('div');
    const root = createRoot(host);
    const source = () => host.querySelector('header a');
    const render = (value) => act(async () => root.render(<MediaPreview value={{ kind: 'vast', mediaType: 'video', ...value }} />));
    try {
        const href = 'https://example.test/item?ref=one';
        await render({ identity: 'one', xml, href });
        expect(source().textContent.trim()).toBe('Source');
        expect(source().href).toBe(href);
        expect(source().target).toBe('_blank');
        expect(source().rel).toBe('noopener noreferrer');
        await act(async () => host.querySelector('[data-section-id="source"]').click());
        expect(host.querySelector('pre').textContent).toBe(xml.trim());
        expect(fetch).not.toHaveBeenCalled();
        const url = 'https://example.test/wrapper.xml';
        await render({ identity: 'two', url, href: 'https://example.test/item?ref=two' });
        expect(source().href).toBe('https://example.test/item?ref=two');
        await render({ identity: 'two', url, href: 'javascript:ignored' });
        expect(source()).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0][0]).toBe(url);
    } finally {
        await act(async () => root.unmount());
    }
});

it('reads inline media without contacting a service and isolates companion frames', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const render = (identity, mediaType) =>
        act(async () => {
            root.render(<MediaPreview value={{ kind: 'vast', identity, mediaType, xml }} />);
        });
    try {
        await render('first', 'video');
        const video = host.querySelector('video');
        expect(video.querySelectorAll('source')).toHaveLength(1);
        expect(video.querySelector('source').src).toBe('https://example.test/demo.mp4');
        video.currentTime = 1;
        await act(async () => video.dispatchEvent(new Event('ended')));
        expect(video.currentTime).toBe(0);
        await act(async () => host.querySelector('[data-section-id="companions"]').click());
        expect(host.querySelector('img').src).toBe('https://example.test/small.png');
        expect(host.querySelectorAll('iframe[sandbox=""]')).toHaveLength(2);
        expect(host.querySelector('iframe[srcdoc]').srcdoc).toBe('<b>Caption</b>');
        expect(host.querySelector('b')).toBeNull();
        await render('other', 'audio');
        expect(host.querySelector('audio source').src).toBe('https://example.test/demo.mp3');
        expect(host.querySelector('iframe,video')).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

it('follows wrapper sources once and never calls tracking URLs', async () => {
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response(wrap('https://example.test/leaf')))
        .mockResolvedValueOnce(
            new Response(xml.replace('<InLine>', '<InLine><Impression>https://example.test/count</Impression>'))
        );
    vi.stubGlobal('fetch', fetch);
    const result = await resolve({ url: 'https://example.test/start' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(result.sources).toEqual([{ src: 'https://example.test/demo.mp4', type: 'video/mp4' }]);
    expect(result.companions).toHaveLength(3);
});

it('stops on cycles, malformed documents, untrusted protocols and cancellation', async () => {
    const url = 'https://example.test/wrapper';
    const fetch = vi.fn().mockResolvedValueOnce(new Response(wrap(url)));
    vi.stubGlobal('fetch', fetch);
    await expect(resolve({ url })).rejects.toThrow(/circular/);
    await expect(resolve({ xml: '<VAST>' })).rejects.toThrow(/Invalid/);
    await expect(resolve({ xml: wrap('javascript:ignored') })).rejects.toThrow(/Invalid/);
    const controller = new AbortController();
    controller.abort();
    await expect(resolve({ url }, controller)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledTimes(1);
});

it('cancels an outstanding wrapper when the record changes and ignores stale results', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    let finish;
    const fetch = vi.fn(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            })
    );
    vi.stubGlobal('fetch', fetch);
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
        await act(async () =>
            root.render(
                <MediaPreview
                    value={{ kind: 'vast', identity: 'one', mediaType: 'video', url: 'https://example.test/a' }}
                />
            )
        );
        const signal = fetch.mock.calls[0][1].signal;
        await act(async () =>
            root.render(<MediaPreview value={{ kind: 'vast', identity: 'two', mediaType: 'audio', xml }} />)
        );
        expect(signal.aborted).toBe(true);
        await act(async () => finish(new Response(xml)));
        expect(host.querySelector('audio source').src).toBe('https://example.test/demo.mp3');
        expect(host.querySelector('video')).toBeNull();
    } finally {
        await act(async () => root.unmount());
    }
});
