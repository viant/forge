import React, { useEffect, useId, useState } from 'react';
import SectionTabRail from './SectionTabRail.jsx';
import { Alert } from './Dialog.jsx';
import { resolveVastPreview } from './vastPreview.js';

function Companion({ item, number }) {
    const title = 'Companion ' + number;
    if (item.kind === 'image') {
        return <img referrerPolicy="no-referrer" alt={item.alt || title} src={item.url} {...item.size} />;
    }
    return (
        <iframe
            title={title}
            sandbox=""
            referrerPolicy="no-referrer"
            src={item.url}
            srcDoc={item.html}
            {...item.size}
        />
    );
}

// MediaPreview keys each player by identity. Keep acknowledgement scoped to
// that player and source, independent of fetch retries and playback state.
function PlaybackWarning({ message, title }) {
    const [open, setOpen] = useState(true);
    return <Alert isOpen={open} title={title} onConfirm={() => setOpen(false)}>{message}</Alert>;
}

export default function VastPreview({ preview, className, onClose }) {
    const { title, details, xml, url, mediaType, href } = preview;
    const panelId = useId();
    const [tab, setTab] = useState('playback');
    const [result, setResult] = useState(null);
    const [retry, setRetry] = useState(0);
    const tabs = [
        { id: 'playback', label: 'Audio / Video Preview' },
        { id: 'companions', label: 'Companion Banners', disabled: !result?.companions.length },
        { id: 'source', label: 'Source' },
    ];
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        setResult(null);
        const deadline = setTimeout(
            () => controller.abort(new DOMException('Media preview timed out.', 'TimeoutError')),
            15000
        );
        resolveVastPreview({ xml, url, mediaType }, signal)
            .then((data) => {
                if (!signal.aborted) setResult(data);
            })
            .catch((error) => {
                if (signal.aborted && signal.reason?.name !== 'TimeoutError') return;
                setResult({
                    error:
                        signal.reason?.message ||
                        (error instanceof TypeError ? 'Unable to load the preview source.' : error.message),
                    companions: [],
                });
            })
            .finally(() => clearTimeout(deadline));
        return () => {
            clearTimeout(deadline);
            controller.abort();
        };
    }, [xml, url, mediaType, retry]);
    const Player = mediaType;
    return (
        <section className={['forge-vast-preview', className].filter(Boolean).join(' ')} aria-label={title}>
            {preview.playbackWarning && (
                <PlaybackWarning key={url} title={title} message={preview.playbackWarning} />
            )}
            <header>
                <strong>{title}</strong>
                {href && (
                    <a className="forge-frame-preview__button forge-frame-preview__button--primary"
                       href={href} target="_blank" rel="noopener noreferrer">
                        Source
                    </a>
                )}
                {onClose && (
                    <button className="forge-frame-preview__button" type="button" onClick={onClose}>
                        Close
                    </button>
                )}
            </header>
            {details.length > 0 && (
                <dl>
                    {details.map(({ label, value }) => (
                        <div key={label}>
                            <dt>{label}</dt>
                            <dd>{value}</dd>
                        </div>
                    ))}
                </dl>
            )}
            <SectionTabRail
                items={tabs}
                selectedId={tab}
                onChange={setTab}
                ariaLabel="Preview"
                panelId={panelId}
            />
            <div role="tabpanel" id={panelId} aria-label={tabs.find((item) => item.id === tab).label}>
                {tab === 'source' ? (
                    <pre>{xml || url}</pre>
                ) : !result ? (
                    <div role="status">Loading preview…</div>
                ) : tab === 'companions' ? (
                    result.companions.length ? (
                        result.companions.map((item, index) => (
                            <Companion key={index} item={item} number={index + 1} />
                        ))
                    ) : (
                        <p>{result.error || 'No companions are included.'}</p>
                    )
                ) : result.error ? (
                    <div role="alert">
                        {result.error}{' '}
                        <button
                            type="button"
                            className="forge-frame-preview__button"
                            onClick={() => setRetry((value) => value + 1)}
                        >
                            Retry
                        </button>
                    </div>
                ) : (
                    <Player
                        controls
                        preload="metadata"
                        aria-label={title}
                        className="forge-media-preview__media"
                        onEnded={(event) => {
                            event.currentTarget.currentTime = 0;
                        }}
                        onError={(event) => {
                            if (event.target === event.currentTarget)
                                setResult({ ...result, error: 'Media playback failed.' });
                        }}
                    >
                        {result.sources.map(({ src, type }, index) => (
                            <source
                                key={index}
                                src={src}
                                type={type || undefined}
                                onError={() => {
                                    if (index === result.sources.length - 1)
                                        setResult({ ...result, error: 'No media source could be played.' });
                                }}
                            />
                        ))}
                    </Player>
                )}
            </div>
        </section>
    );
}
