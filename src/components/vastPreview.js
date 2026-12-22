import { playbackURL } from './mediaPreview.js';

// A preview reads the media manifest only. Do not run ad scripts, follow click
// URLs, or send impression, tracking or error beacons while inspecting it.
const maxBytes = 2 * 1024 * 1024;
const maxWrappers = 5;
const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const content = (node) => node?.textContent?.trim() || '';

async function readManifest(url, signal) {
    const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    if (!response.ok) throw new Error('Preview source returned HTTP ' + response.status + '.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0,
        xml = '';
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) return xml + decoder.decode();
            size += value.byteLength;
            if (size > maxBytes) {
                await reader.cancel();
                throw new Error('Preview source is too large.');
            }
            xml += decoder.decode(value, { stream: true });
        }
    } finally {
        reader.releaseLock();
    }
}

function parseManifest(xml) {
    if (xml.length > maxBytes || /<!DOCTYPE/i.test(xml)) throw new Error('Unsupported preview document.');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (!['VAST', 'DAAST'].includes(doc.documentElement?.localName) || elements(doc, 'parsererror').length)
        throw new Error('Invalid media manifest.');
    return doc;
}

function companionResource(node) {
    const image = elements(node, 'StaticResource').find((item) =>
        /^image\//i.test(item.getAttribute('creativeType') || 'image/')
    );
    const size = {};
    for (const key of ['width', 'height']) {
        const value = Number(node.getAttribute(key));
        if (Number.isSafeInteger(value) && value > 0) size[key] = value;
    }
    const url = playbackURL(content(image));
    if (url) return { kind: 'image', url, alt: content(elements(node, 'AltText')[0]), size };
    const frame = playbackURL(content(elements(node, 'IFrameResource')[0]));
    if (frame) return { kind: 'frame', url: frame, size };
    const html = content(elements(node, 'HTMLResource')[0]);
    if (html) return { kind: 'html', html, size };
}

export async function resolveVastPreview({ xml, url, mediaType }, signal) {
    const visited = new Set();
    const companions = [];
    for (let depth = 0; depth <= maxWrappers; depth++) {
        signal.throwIfAborted();
        if (!xml) {
            if (!url || visited.has(url)) throw new Error('Invalid or circular media wrapper.');
            visited.add(url);
            xml = await readManifest(url, signal);
        }
        signal.throwIfAborted();
        const doc = parseManifest(xml);
        const ad = elements(doc, 'Ad').find(
            (node) => elements(node, 'InLine').length || elements(node, 'Wrapper').length
        );
        if (!ad) throw new Error('No preview is available in this response.');
        for (const item of elements(ad, 'Companion')) {
            const resource = companionResource(item);
            if (resource) companions.push(resource);
        }
        const wrapper = elements(ad, 'Wrapper')[0];
        if (wrapper) {
            url = playbackURL(
                content(elements(wrapper, 'VASTAdTagURI')[0] || elements(wrapper, 'DAASTAdTagURI')[0])
            );
            xml = '';
            continue;
        }
        const sources = [];
        let script = false;
        for (const file of elements(ad, 'MediaFile')) {
            const type = file.getAttribute('type')?.toLowerCase() || '';
            if (/javascript|flash/.test(type) || /vpaid/i.test(file.getAttribute('apiFramework') || '')) {
                script = true;
                continue;
            }
            const src = playbackURL(content(file));
            if (src && (!type || type.startsWith(mediaType + '/'))) sources.push({ src, type });
        }
        const error = sources.length
            ? ''
            : script
            ? 'This preview requires a script that cannot run in the player (901).'
            : 'No playable media was found.';
        return { sources, companions, error };
    }
    throw new Error('Too many nested media wrappers.');
}
