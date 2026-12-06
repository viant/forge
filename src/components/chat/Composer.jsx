import {useForgeTheme, usesSharedDesignSystem} from '../ThemeBoundary.jsx';
import Popover from '../Popover.jsx';
// Composer.jsx – TextArea prompt with send/upload/tools controls
import React, { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";
import { Button, Menu, MenuDivider, MenuItem, Tag, TextArea } from "@blueprintjs/core";

import {isUnresolvedUpload} from '../../hooks/useUpload.js';
import DocumentComposer from './DocumentComposer.jsx';
import {typographyProps} from '../Typography.jsx';
import Icon from '../Icon.jsx';
import BundlesDialog from "./BundlesDialog.jsx";
import QueuedRequestDialog from "./QueuedRequestDialog.jsx";
import CameraCapture from "./CameraCapture.jsx";

function composerMaxHeightPx(maxRows, paddingTopPx) {
    const safeRows = Math.max(1, Number(maxRows) || 1);
    const safePad = Math.max(0, Number(paddingTopPx) || 0);
    const estimatedLineHeightPx = 20; // close enough; Blueprint will compute exact height
    return (safeRows * estimatedLineHeightPx) + safePad + 16;
}

const COMPOSER_DRAFTS_KEY = 'forge.composerDrafts.v1';
const COMPOSER_HISTORY_KEY = 'forge_composer_history';
const COMPOSER_PREFILL_EVENT = 'forge:composer-prefill';
const CONVERSATION_ACTIVE_EVENT = 'forge:conversation-active';

function currentConversationIdFromLocation() {
    if (typeof window === 'undefined') return '';
    const match = String(window.location?.pathname || '').match(/\/conversation\/([^/?#]+)/);
    return match ? decodeURIComponent(match[1]) : '';
}

function readStoredDraftMap() {
    if (typeof window === 'undefined') return {};
    try {
        const raw = window.sessionStorage?.getItem(COMPOSER_DRAFTS_KEY) || '{}';
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
        return {};
    }
}

function writeStoredDraftMap(value = {}) {
    if (typeof window === 'undefined') return;
    try {
        window.sessionStorage?.setItem(COMPOSER_DRAFTS_KEY, JSON.stringify(value || {}));
    } catch (_) {}
}

function readStoredDraft(conversationId = '') {
    const map = readStoredDraftMap();
    const key = String(conversationId || '').trim() || '__pending__';
    return String(map[key] || '').trim();
}

function consumeStoredDraft(conversationId = '') {
    const map = readStoredDraftMap();
    const key = String(conversationId || '').trim() || '__pending__';
    const value = String(map[key] || '').trim();
    if (!value) return '';
    delete map[key];
    writeStoredDraftMap(map);
    return value;
}

function movePendingDraftToConversation(conversationId = '') {
    const id = String(conversationId || '').trim();
    if (!id) return '';
    const map = readStoredDraftMap();
    const pending = String(map.__pending__ || '').trim();
    if (!pending || String(map[id] || '').trim()) return '';
    delete map.__pending__;
    map[id] = pending;
    writeStoredDraftMap(map);
    return pending;
}

function storeDraftForConversation(conversationId = '', draft = '') {
    const id = String(conversationId || '').trim() || '__pending__';
    const text = String(draft || '');
    const map = readStoredDraftMap();
    if (text.trim()) {
        map[id] = text;
    } else {
        delete map[id];
    }
    writeStoredDraftMap(map);
}

export default function Composer({
    appearance,
    draftKey,
    draftValue,
    onDraftChange,
    tools = [],
    toolOptions,
    selectedTools: selectedToolsProp,
	    onToolsChange,
	    autoSelectTools = false,
	    onAutoSelectToolsChange,
	    agentOptions,
	    agentValue,
	    onAgentChange,
    modelOptions,
    modelInfo,
    modelValue,
    onModelChange,
    reasoningOptions,
    reasoningValue,
    onReasoningChange,
    activeChips = [],
    onChipClick,
    onChipClear,
    commandCenter = false,
    submitMode,
    submitLabel,
    queueCount,
    queuedTurns,
    queueRunning = false,
    usageSummary,
    usageTooltip,
    onQueueCancel,
    onQueueMove,
    onQueueEdit,
    onQueueSteer,
    onSubmit,
    onDropFiles,
    onOpenAttach,
    onOpenSettings,
    onAbort,
    showTools = false,
    showUpload = false,
    showSettings = false,
    showAbort = false,
    uploadTooltip = 'upload',
    settingsTooltip,
    sendTooltip,
    abortTooltip,
    showMic = false,
    micTooltip,
    micOn: micOnProp,
    defaultMicOn = false,
    onToggleMic,
    onCaptureAudio,
    onCaptureImage,
    inputComponent: InputComponent,
    inputProps = {},
    disabled: disabledProp = false,
    attachments = [],
    uploads = [],
    onCancelUpload,
    onRetryUpload,
    onRemoveAttachment,
	autoResize = true,
	maxRows = 10,
	getMessageHistory: getMessageHistoryProp,
	historyOnFocus = false,
	}) {
	// Fallback: read forge_composer_history from localStorage when chat service doesn't pass getComposerHistory.
	const getMessageHistory = useMemo(() => {
		if (typeof getMessageHistoryProp === 'function') return getMessageHistoryProp;
		const MAX = 10;
		return (prefix) => {
			try {
				const raw = localStorage.getItem(COMPOSER_HISTORY_KEY);
				const list = raw ? JSON.parse(raw) : [];
				if (!Array.isArray(list)) return [];
				const p = String(prefix || '').trim().toLowerCase();
				if (!p) return list.slice(-MAX);
				return list.filter((item) => String(item || '').toLowerCase().includes(p)).slice(-MAX);
			} catch (_) {
				return [];
			}
		};
	}, [getMessageHistoryProp]);

    const sharedDesignSystem=usesSharedDesignSystem(useForgeTheme());
    const documentAppearance = appearance === 'document';
    if (appearance && !documentAppearance) throw new Error(`Unsupported chat appearance: ${appearance}`);
    const inputHostRef = useRef(null);
    const pendingScopedSubmit = useRef(null);
    const [scopedSubmitting, setScopedSubmitting] = useState(false);
    const currentDraftKey = useRef(draftKey);
    currentDraftKey.current = draftKey;
    const disabled = disabledProp || scopedSubmitting;
	const [draft, setDraft] = useState(String(draftValue || ""));
    const [composerCollapsed, setComposerCollapsed] = useState(false);
	const [historyOpen, setHistoryOpen] = useState(false);
	const [historySuggestions, setHistorySuggestions] = useState([]);
	const historyCloseTimerRef = useRef(null);
	const [selectedToolsInternal, setSelectedToolsInternal] = useState([]);
	const selectedTools = (selectedToolsProp !== undefined) ? selectedToolsProp : selectedToolsInternal;
	const [micOnInternal, setMicOnInternal] = useState(!!defaultMicOn);
	const [agentOpen, setAgentOpen] = useState(false);
	const [modelOpen, setModelOpen] = useState(false);
	const [reasoningOpen, setReasoningOpen] = useState(false);
	const [queueOpen, setQueueOpen] = useState(false);
    const [queueEdit, setQueueEdit] = useState(null);
    const openQueueEdit = turn => setQueueEdit({turn, content: String(turn?.content || turn?.preview || '')});
    const queueEditor = <QueuedRequestDialog request={queueEdit}
        onChange={content => setQueueEdit(current => current ? {...current, content} : null)}
        onCancel={() => setQueueEdit(null)}
        onSave={() => {
            const editing = queueEdit;
            setQueueEdit(null);
            if (editing) onQueueEdit?.(editing.turn, editing.content);
        }}/>;
	const [bundlesOpen, setBundlesOpen] = useState(false);
	const [bundlesMenuOpen, setBundlesMenuOpen] = useState(false);
	const [inputInvalid, setInputInvalid] = useState(false);
	const micOn = (micOnProp !== undefined) ? !!micOnProp : micOnInternal;
	const draftRef = useRef(String(draftValue || ""));
    const draftRevision = useRef(0);
	const recognitionRef = useRef(null);
	const recognitionRestartRef = useRef(false);
	const dictationBaseRef = useRef('');
	const dictationFinalRef = useRef('');
	const mediaRecorderRef = useRef(null);
	const mediaStreamRef = useRef(null);
	const mediaChunksRef = useRef([]);
	const recordingStartTsRef = useRef(0);
	const lastManualAgentRef = useRef('');
    const inputValueResolverRef = useRef(null);

	const updateDraft = useCallback((nextValue) => {
		const prev = String(draftRef.current || "");
		const resolved = typeof nextValue === 'function' ? nextValue(prev) : nextValue;
		const next = String(resolved || "");
        draftRevision.current++;
		draftRef.current = next;
		setDraft((current) => current === next ? current : next);
		onDraftChange?.(next);
	}, [onDraftChange]);

	useEffect(() => {
		if (draftValue === undefined) return;
		const next = String(draftValue || "");
        if (draftRef.current !== next) draftRevision.current++;
		draftRef.current = next;
		setDraft((prev) => prev === next ? prev : next);
	}, [draftValue]);

	useEffect(() => {
		draftRef.current = String(draft || "");
	}, [draft]);

	useEffect(() => {
	    const applyPrefill = (prompt, conversationId = '') => {
	        const targetId = String(conversationId || '').trim();
	        const currentId = draftKey !== undefined ? String(draftKey) : currentConversationIdFromLocation();
	        if (targetId && currentId && targetId !== currentId) return;
	        const next = String(prompt || '');
            if (draftKey !== undefined) {
                updateDraft(next);
                return;
            }
	        setDraft((prev) => {
	            if (prev && prev.trim()) return prev;
	            draftRef.current = next;
	            onDraftChange?.(next);
	            return next;
	        });
	    };

	    const restoreCurrentDraft = (conversationId = '') => {
	        if (draftKey !== undefined) return;
	        const currentId = String(conversationId || currentConversationIdFromLocation()).trim();
	        const moved = movePendingDraftToConversation(currentId);
	        const restored = moved || consumeStoredDraft(currentId) || (!currentId ? consumeStoredDraft('__pending__') : '');
	        if (restored) {
	            setDraft((prev) => {
	                if (prev && prev.trim()) return prev;
	                draftRef.current = restored;
	                onDraftChange?.(restored);
	                return restored;
	            });
	        }
	    };

	    const handlePrefill = (event) => {
	        const prompt = String(event?.detail?.prompt || '').trim();
	        const conversationId = String(event?.detail?.conversationId || '').trim();
	        if (!prompt) return;
	        applyPrefill(prompt, conversationId);
	    };

	    const handleConversationActive = (event) => {
	        const conversationId = String(event?.detail?.id || '').trim();
	        restoreCurrentDraft(conversationId);
	    };

	    restoreCurrentDraft();
	    window.addEventListener(COMPOSER_PREFILL_EVENT, handlePrefill);
	    window.addEventListener(CONVERSATION_ACTIVE_EVENT, handleConversationActive);
	    window.addEventListener('popstate', handleConversationActive);
	    return () => {
	        window.removeEventListener(COMPOSER_PREFILL_EVENT, handlePrefill);
	        window.removeEventListener(CONVERSATION_ACTIVE_EVENT, handleConversationActive);
	        window.removeEventListener('popstate', handleConversationActive);
	    };
	}, [draftKey, onDraftChange, updateDraft]);

	useEffect(() => {
	    if (draftKey !== undefined) return;
	    storeDraftForConversation(currentConversationIdFromLocation(), draft);
	}, [draft]);

	const updateHistorySuggestions = useCallback((prefix) => {
		if (typeof getMessageHistory !== 'function') return;
		const p = prefix !== undefined ? String(prefix).trim() : draft.trim();
		const list = getMessageHistory(p) || [];
		const next = Array.isArray(list) ? list.slice(0, 10) : [];
		setHistorySuggestions(next);
		setHistoryOpen(p.length > 0 && next.length > 0);
	}, [getMessageHistory, draft]);

	const openHistoryOnFocus = useCallback(() => {
		if (typeof getMessageHistory !== 'function') return;
		if (historyCloseTimerRef.current) {
			clearTimeout(historyCloseTimerRef.current);
			historyCloseTimerRef.current = null;
		}
		if (historyOnFocus) {
			updateHistorySuggestions(undefined);
		} else if (draft.trim()) {
			updateHistorySuggestions(draft);
		} else {
			setHistorySuggestions([]);
			setHistoryOpen(false);
		}
	}, [getMessageHistory, updateHistorySuggestions, draft, historyOnFocus]);

	const closeHistory = useCallback(() => {
		historyCloseTimerRef.current = setTimeout(() => setHistoryOpen(false), 150);
	}, []);

	const onSelectHistoryItem = useCallback((text) => {
		updateDraft(text);
		setHistoryOpen(false);
		if (historyCloseTimerRef.current) {
			clearTimeout(historyCloseTimerRef.current);
			historyCloseTimerRef.current = null;
		}
	}, []);

	useEffect(() => {
		return () => {
			if (historyCloseTimerRef.current) clearTimeout(historyCloseTimerRef.current);
		};
	}, []);

	const setMicEnabled = (enabled) => {
	    const next = !!enabled;
	    if (micOnProp === undefined) setMicOnInternal(next);
	    onToggleMic?.(next);
	};

		const toggleMic = () => setMicEnabled(!micOn);

	    useEffect(() => {
	        if (!autoSelectTools) return;
	        setBundlesOpen(false);
	    }, [autoSelectTools]);

	const getSpeechRecognitionCtor = () => {
	    try {
	        if (typeof window === 'undefined') return null;
	        return window.SpeechRecognition || window.webkitSpeechRecognition || null;
	    } catch (_) {
	        return null;
	    }
	};

	const ensureRecognition = () => {
	    const existing = recognitionRef.current;
	    if (existing) return existing;
	    const Ctor = getSpeechRecognitionCtor();
	    if (!Ctor) return null;
	    const rec = new Ctor();
	    rec.continuous = true;
	    rec.interimResults = true;
	    rec.maxAlternatives = 1;
	    recognitionRef.current = rec;
	    return rec;
	};

	const startDictation = () => {
	    const rec = ensureRecognition();
	    if (!rec) return false;
	    dictationBaseRef.current = String(draft || '');
	    dictationFinalRef.current = '';
	    recognitionRestartRef.current = true;
	    try { rec.start(); } catch (_) {}
	    return true;
	};

	const stopDictation = () => {
	    recognitionRestartRef.current = false;
	    const rec = recognitionRef.current;
	    if (!rec) return;
	    try { rec.stop(); } catch (_) {}
	};

	const canRecordAudio = () => {
	    try {
	        if (typeof window === 'undefined') return false;
	        if (typeof window.MediaRecorder === 'undefined') return false;
	        return !!(navigator?.mediaDevices?.getUserMedia);
	    } catch (_) {
	        return false;
	    }
	};

	const preferredAudioMimeType = () => {
	    if (!canRecordAudio()) return '';
	    const isSupported = (type) => {
	        try { return typeof window.MediaRecorder.isTypeSupported === 'function' && window.MediaRecorder.isTypeSupported(type); } catch (_) { return false; }
	    };
	    const candidates = [
	        'audio/webm;codecs=opus',
	        'audio/webm',
	        'audio/ogg;codecs=opus',
	        'audio/ogg',
	        'audio/mp4',
	    ];
	    for (const type of candidates) {
	        if (isSupported(type)) return type;
	    }
	    return '';
	};

	const stopRecordingStream = () => {
	    const stream = mediaStreamRef.current;
	    mediaStreamRef.current = null;
	    if (!stream) return;
	    try {
	        const tracks = typeof stream.getTracks === 'function' ? stream.getTracks() : [];
	        tracks.forEach(t => {
	            try { t.stop(); } catch (_) {}
	        });
	    } catch (_) {}
	};

	const stopRecording = () => {
	    const rec = mediaRecorderRef.current;
	    if (!rec) {
	        stopRecordingStream();
	        return;
	    }
	    try {
	        if (rec.state !== 'inactive') rec.stop();
	    } catch (_) {
	        mediaRecorderRef.current = null;
	        stopRecordingStream();
	    }
	};

	const startRecording = async () => {
	    if (!canRecordAudio()) return false;
	    if (mediaRecorderRef.current) return true;
	    let stream = null;
	    try {
	        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
	    } catch (_) {
	        return false;
	    }
	    if (!stream) return false;
	    mediaStreamRef.current = stream;

	    const mimeType = preferredAudioMimeType();
	    let recorder = null;
	    try {
	        recorder = mimeType ? new window.MediaRecorder(stream, { mimeType }) : new window.MediaRecorder(stream);
	    } catch (_) {
	        stopRecordingStream();
	        return false;
	    }

	    mediaRecorderRef.current = recorder;
	    mediaChunksRef.current = [];
	    recordingStartTsRef.current = Date.now();

	    recorder.ondataavailable = (event) => {
	        try {
	            if (event?.data && event.data.size > 0) mediaChunksRef.current.push(event.data);
	        } catch (_) {}
	    };

	    recorder.onerror = () => {
	        try { stopRecording(); } catch (_) {}
	        // If dictation is available, keep the mic enabled as "dictation-only".
	        const hasDictation = !!getSpeechRecognitionCtor();
	        if (!hasDictation) setMicEnabled(false);
	    };

	    recorder.onstop = () => {
	        const chunks = Array.isArray(mediaChunksRef.current) ? mediaChunksRef.current : [];
	        const type = String(recorder.mimeType || mimeType || 'audio/webm');
	        const blob = new Blob(chunks, { type });
	        mediaChunksRef.current = [];
	        mediaRecorderRef.current = null;
	        stopRecordingStream();

	        if (!blob || blob.size === 0) return;
	        const ext = (() => {
	            if (type.includes('ogg')) return 'ogg';
	            if (type.includes('mp4')) return 'mp4';
	            return 'webm';
	        })();
	        const ts = new Date(recordingStartTsRef.current || Date.now());
	        const safeStamp = ts.toISOString().replaceAll(':', '-').replaceAll('.', '-');
	        const name = `voice-${safeStamp}.${ext}`;
	        try {
	            const file = new File([blob], name, { type });
	            (async () => {
	                const transcript = await transcribeAudioFile(file);
	                if (transcript) {
	                    updateDraft((prev) => {
	                        const base = String(prev || '').trim();
	                        const sep = base ? ' ' : '';
	                        return `${base}${sep}${transcript}`.trim();
	                    });
	                    return;
	                }
	                onCaptureAudio?.(file);
	            })();
	        } catch (_) {}
	    };

	    try {
	        recorder.start(250);
	    } catch (_) {
	        mediaRecorderRef.current = null;
	        stopRecordingStream();
	        return false;
	    }

	    return true;
	};

	const resolveAPIBaseURL = () => {
	    try {
	        const raw = (typeof process !== 'undefined' && process?.env) ? process.env.DATA_URL : '';
	        const value = String(raw || '').trim();
	        if (!value || value === '/') return '';
	        return value.replace(/\/+$/, '');
	    } catch (_) {
	        return '';
	    }
	};

	const transcribeAudioFile = async (file) => {
	    if (!file) return '';
	    let response;
	    try {
	        const base = resolveAPIBaseURL();
	        const url = `${base}/v1/api/speech/transcribe`;
	        const form = new FormData();
	        form.append('file', file, file.name);
	        response = await fetch(url, { method: 'POST', body: form, credentials: 'include' });
	    } catch (_) {
	        return '';
	    }
	    if (!response || !response.ok) return '';
	    try {
	        const data = await response.json();
	        return String(data?.text || '').trim();
	    } catch (_) {
	        return '';
	    }
	};

	useEffect(() => {
	    if (!showMic) return;
	    const rec = ensureRecognition();
	    if (!rec) return;

	    rec.onresult = (event) => {
	        try {
	            let interim = '';
	            for (let i = event.resultIndex; i < event.results.length; i++) {
	                const res = event.results[i];
	                const text = String(res?.[0]?.transcript || '').trim();
	                if (!text) continue;
	                if (res.isFinal) {
	                    dictationFinalRef.current = (dictationFinalRef.current ? `${dictationFinalRef.current} ` : '') + text;
	                } else {
	                    interim = (interim ? `${interim} ` : '') + text;
	                }
	            }
	            const base = String(dictationBaseRef.current || '').trim();
	            const finalText = String(dictationFinalRef.current || '').trim();
	            const parts = [base, finalText, interim].filter(Boolean);
	            updateDraft(parts.join(' ').trim());
	        } catch (_) {}
	    };

	    rec.onerror = () => {
	        recognitionRestartRef.current = false;
	        // If we're recording audio, keep the mic "on" and just stop dictation.
	        const recorder = mediaRecorderRef.current;
	        const isRecording = !!recorder && String(recorder.state || '').toLowerCase() === 'recording';
	        if (!isRecording) {
	            setMicEnabled(false);
	        }
	    };

	    rec.onend = () => {
	        if (!recognitionRestartRef.current) return;
	        try { rec.start(); } catch (_) {}
	    };

	    return () => {
	        rec.onresult = null;
	        rec.onerror = null;
	        rec.onend = null;
	    };
	    // eslint-disable-next-line react-hooks/exhaustive-deps
	}, [showMic, micOnProp]);

	useEffect(() => {
	    if (!showMic) return;
	    if (disabled) {
	        if (micOn) setMicEnabled(false);
	        return;
	    }
	    let cancelled = false;
	    const start = async () => {
	        const startedDictation = startDictation();
	        if (startedDictation) return;

	        const startedRecording = await startRecording();
	        if (cancelled) {
	            if (startedRecording) stopRecording();
	            return;
	        }
	        if (!startedRecording) {
	            setMicEnabled(false);
	        }
	    };

	    if (micOn) {
	        start();
	    } else {
	        stopRecording();
	        stopDictation();
	    }

	    return () => {
	        cancelled = true;
	    };
	    // eslint-disable-next-line react-hooks/exhaustive-deps
	}, [micOn, showMic, disabled]);

	useEffect(() => {
	    return () => {
	        try { stopRecording(); } catch (_) {}
	        try { stopDictation(); } catch (_) {}
	        try { stopRecordingStream(); } catch (_) {}
	        recognitionRef.current = null;
	    };
	    // eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

    useLayoutEffect(() => {
        if (!documentAppearance) return;
        const input = inputHostRef.current?.querySelector('textarea, [contenteditable="true"]');
        if (!input) return;
        if (input.tagName !== 'TEXTAREA') return;
        let active = true;
        const resize = () => {
            if (!active) return;
            input.style.height = 'auto';
            const minimum = parseFloat(getComputedStyle(input).minHeight) || 36;
            input.style.height = `${Math.min(200, Math.max(minimum, input.scrollHeight))}px`;
        };
        resize();
        let width = input.getBoundingClientRect().width;
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
            const next = input.getBoundingClientRect().width;
            if (next !== width) {width = next; resize();}
        });
        observer?.observe(input);
        document.fonts?.ready?.then(resize);
        return () => {active = false; observer?.disconnect();};
    }, [draft, documentAppearance]);

    const handleSubmit = (e) => {
        e.preventDefault();
        if (disabled || pendingScopedSubmit.current || inputInvalid || uploads.some(isUnresolvedUpload)) return;
        const resolver = inputValueResolverRef.current;
        const resolvedValue = typeof resolver === 'function' ? resolver() : '';
        if (resolvedValue === null) return;
        const resolution = typeof resolvedValue === 'object' ? resolvedValue : {content: resolvedValue};
        const content = String(resolution.content || draftRef.current || '').trim();
        const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
        if (!content && !hasAttachments) return;
        const complete = () => {
            setHistoryOpen(false);
            updateDraft('');
            if (documentAppearance) requestAnimationFrame(() => {
                inputHostRef.current?.querySelector('textarea, [contenteditable="true"]')?.focus({preventScroll: true});
                inputHostRef.current?.closest('[data-testid="chat-root"]')?.dispatchEvent(new CustomEvent('forge:chat-submitted', {bubbles: true}));
            });
        };
        if (!resolution.lookupSelections) {
            storeDraftForConversation(currentConversationIdFromLocation(), '');
            onSubmit?.({content, toolNames: selectedTools});
            complete();
            return;
        }
        const submission = {};
        const submittedDraft = draftRef.current;
        const submittedRevision = draftRevision.current;
        pendingScopedSubmit.current = submission;
        setScopedSubmitting(true);
        const finish = () => {
            if (pendingScopedSubmit.current !== submission) return;
            pendingScopedSubmit.current = null;
            setScopedSubmitting(false);
        };
        const onAccepted = () => {
            if (pendingScopedSubmit.current !== submission) return;
            let retainedDraft;
            if (currentDraftKey.current === draftKey) {
                if (draftRevision.current === submittedRevision && draftRef.current === submittedDraft) complete();
                else retainedDraft = draftRef.current;
            } else {
                onDraftChange?.(current => current === submittedDraft ? '' : current);
            }
            finish();
            return {retainedDraft};
        };
        try {
            const pending = onSubmit?.({content, toolNames: selectedTools, lookupSelections: resolution.lookupSelections, onAccepted});
            Promise.resolve(pending).then(finish, finish);
        } catch {
            finish();
        }
    };

    const handleComposerKeyDown = (event) => {
        if (!event) return;
        if (event.key !== 'Enter') return;
        if (event.shiftKey) return;
        if (event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        handleSubmit(event);
    };

    const handleAbort = (e) => {
        e.preventDefault();
        onAbort?.();
    };

    // Reflect global loading lock by disabling the action controls and showing a spinner
    const actionDisabled = disabled;
    const effectiveSubmitMode = String(submitMode || '').trim().toLowerCase();
    const isQueueMode = effectiveSubmitMode === 'queue';
    const submitText = String(submitLabel || (isQueueMode ? 'Queue' : 'Send'));
    const showAbortButton = !!showAbort;
    const terminateOverridesSubmit = showAbortButton && !commandCenter;
    const submitIconEl = isQueueMode ? (
        <Icon name="lucide:list" />
    ) : (
        <Icon name="lucide:send" />
    );
    const abortIconEl = <Icon name="lucide:square" />;

    const hasToolsPicker = Array.isArray(toolOptions) ? toolOptions.length > 0 : Array.isArray(tools) && tools.length > 0;
    const effectiveToolOptions = Array.isArray(toolOptions)
        ? toolOptions
        : (Array.isArray(tools) ? tools.map(t => ({ value: String(t), label: String(t) })) : []);

	const withTooltip = (node, content) => {
	    const text = String(content || '').trim();
	    if (!text || !React.isValidElement(node)) {
	        return node;
	    }
	    const existingTitle = String(node.props?.title || '').trim();
	    if (existingTitle) {
	        return node;
	    }
	    return React.cloneElement(node, { title: text });
	};

	const renderStablePopover = ({
	    open = false,
	    content = null,
	    onInteraction,
	    placement = 'bottom-start',
	    closeOnContentClick = true,
	    button = null,
	}) => {
	    if (!React.isValidElement(button)) {
	        return button;
	    }
	    if (!open) {
	        return button;
	    }
	    return (
	        <Popover
	            content={content}
	            isOpen={open}
	            onInteraction={onInteraction}
	            closeOnContentClick={closeOnContentClick}
	            placement={placement}
	        >
	            {button}
	        </Popover>
	    );
	};

	const normalizedAgentOptions = useMemo(() => {
	    const list = Array.isArray(agentOptions) ? agentOptions : [];
	    return list.map((opt) => ({
	        ...opt,
	        label: String(opt?.label ?? opt?.name ?? opt?.title ?? opt?.value ?? opt?.id ?? ''),
	    }));
	}, [agentOptions]);

	const normalizedModelOptions = useMemo(() => {
	    const list = Array.isArray(modelOptions) ? modelOptions : [];
	    return list.map((opt) => ({
	        ...opt,
	        // Prefer explicit option labels; when options are auto-derived with label=value,
	        // use workspace `modelInfo[modelId].name` if available.
	        label: (() => {
	            const value = String(opt?.value ?? opt?.id ?? '').trim();
	            const rawLabel = String(opt?.label ?? opt?.name ?? opt?.title ?? '').trim();
	            const infoLabel = (modelInfo && value && modelInfo?.[value]?.name)
	                ? String(modelInfo[value].name).trim()
	                : '';
	            if (infoLabel && (!rawLabel || rawLabel === value)) return infoLabel;
	            return rawLabel || value;
	        })(),
	    }));
	}, [
	    // Some Forge contexts may mutate option arrays in-place; derive a stable signature
	    // so the memo recomputes when option content changes.
	    Array.isArray(modelOptions)
	        ? modelOptions.map((o) => `${String(o?.value ?? o?.id ?? '').trim()}:${String(o?.label ?? o?.name ?? o?.title ?? '').trim()}`).join('|')
	        : '',
	    modelInfo,
	]);

	const normalizeString = (value) => String(value || '').trim();
	const bundleIdFromTool = (toolOptionOrValue) => {
	    const explicit = toolOptionOrValue && typeof toolOptionOrValue === 'object'
	        ? (toolOptionOrValue.bundle || toolOptionOrValue.toolset || toolOptionOrValue.connector)
	        : '';
	    const explicitKey = normalizeString(explicit);
	    if (explicitKey) return explicitKey;

	    const raw = normalizeString(
	        (toolOptionOrValue && typeof toolOptionOrValue === 'object')
	            ? (toolOptionOrValue.value ?? toolOptionOrValue.id)
	            : toolOptionOrValue
	    );
	    if (!raw) return '';
	    // Tool names are primarily "service:method". Preserve service IDs containing '/' (e.g. system/exec).
	    if (raw.includes(':')) return raw.split(':')[0];
	    // Some tool names are expressed as "service/tool" (e.g. agentExec/coder). In that case the bundle is the service prefix.
	    if (raw.includes('/')) return raw.split('/')[0];
	    if (raw.includes('.')) return raw.split('.')[0];
	    return raw;
	};

	const bundleLabelFromId = (bundleID) => {
	    const id = normalizeString(bundleID);
	    if (!id) return '';
	    const key = id.toLowerCase();
	    const special = {
	        llm: 'LLM',
	        mcp: 'MCP',
	        api: 'API',
	        ui: 'UI',
	        db: 'DB',
	        webdriver: 'WebDriver',
	        agentexec: 'Agent Exec',
	    };
	    if (special[key]) return special[key];

	    const spaced = id
	        .replaceAll(/([a-z])([A-Z])/g, '$1 $2')
	        .replaceAll(/[\\/_-]+/g, ' ')
	        .trim();
	    if (!spaced) return id;

	    return spaced
	        .split(/\s+/g)
	        .filter(Boolean)
	        .map((w) => {
	            const word = String(w);
	            const lower = word.toLowerCase();
	            if (lower === word && word.length <= 4) return word.toUpperCase();
	            return lower.charAt(0).toUpperCase() + lower.slice(1);
	        })
	        .join(' ');
	};

	const buildBundleCatalog = (options) => {
	    const toolToBundle = new Map();
	    const bundleToTools = new Map();
	    const bundleToLabel = new Map();

	    const opts = Array.isArray(options) ? options : [];
	    for (const opt of opts) {
	        const toolValue = normalizeString(opt?.value ?? opt?.id);
	        if (!toolValue) continue;
	        const bundleID = bundleIdFromTool(opt) || bundleIdFromTool(toolValue);
	        if (!bundleID) continue;
	        toolToBundle.set(toolValue, bundleID);
	        if (!bundleToTools.has(bundleID)) bundleToTools.set(bundleID, []);
	        bundleToTools.get(bundleID).push(toolValue);
	        const label = normalizeString(opt?.bundleLabel ?? opt?.toolsetLabel ?? opt?.connectorLabel) || bundleLabelFromId(bundleID);
	        if (!bundleToLabel.has(bundleID)) bundleToLabel.set(bundleID, label);
	    }

	    const bundles = Array.from(bundleToTools.entries()).map(([id, tools]) => {
	        const label = bundleToLabel.get(id) || bundleLabelFromId(id) || id;
	        const iconText = label ? label.charAt(0).toUpperCase() : id.charAt(0).toUpperCase();
	        return { id, label, iconText, tools };
	    }).sort((a, b) => a.label.localeCompare(b.label));

	    const byId = new Map(bundles.map(b => [b.id, b]));
	    return { bundles, byId, toolToBundle };
	};

	const bundleCatalog = useMemo(() => buildBundleCatalog(effectiveToolOptions), [JSON.stringify(effectiveToolOptions || [])]);
	const selectedBundleIDs = useMemo(() => {
	    const ids = new Set();
	    for (const toolName of (Array.isArray(selectedTools) ? selectedTools : [])) {
	        const tool = normalizeString(toolName);
	        if (!tool) continue;
	        const bundleID = bundleCatalog.toolToBundle.get(tool) || bundleIdFromTool(tool);
	        if (bundleID) ids.add(bundleID);
	    }
	    const ordered = bundleCatalog.bundles.map(b => b.id).filter(id => ids.has(id));
	    const missing = Array.from(ids).filter(id => !ordered.includes(id));
	    return [...ordered, ...missing];
	}, [bundleCatalog, JSON.stringify(selectedTools || [])]);

	const optionLabel = (options, currentValue) => {
	    const current = normalizeString(currentValue);
	    if (!current) return '—';
	    const list = Array.isArray(options) ? options : [];
	    const match = list.find((opt) => normalizeString(opt?.value ?? opt?.id) === current);
	    return normalizeString(match?.label) || current;
	};

	const visibleChips = (() => {
	    const chips = Array.isArray(activeChips) ? activeChips : [];
	    const hidden = new Set(['tools', 'agent', 'model', 'reasoningEffort']);
	    return chips.filter(c => !hidden.has(String(c?.id || '')));
	})();

	const updateSelectedTools = (next) => {
	    const normalized = Array.isArray(next) ? next : [];
	    if (selectedToolsProp === undefined) setSelectedToolsInternal(normalized);
	    onToolsChange?.(normalized);
	};

		const optionMenu = (options, currentValue, onChange, close) => (
		    <Menu>
		        {(Array.isArray(options) ? options : []).map((opt) => {
	                const val = String(opt?.value ?? opt?.id ?? '');
	                if (!val) return null;
	                const label = String(opt?.label ?? val);
	                const checked = String(currentValue || '') === val;
	                return (
	                    <MenuItem
	                        key={val}
	                        text={label}
	                        {...(sharedDesignSystem?{selected:checked}:{icon:checked?'tick':'blank'})}
	                        onClick={() => {
	                            onChange?.(val);
	                            close(false);
	                        }}
	                    />
	                );
	            })}
	        </Menu>
	    );

		const agentMenu = (options, currentValue, onChange, close) => {
		    const list = Array.isArray(options) ? options : [];
		    const filtered = list.filter((opt) => String(opt?.value ?? opt?.id ?? '') !== 'auto');
		    const isAuto = String(currentValue || '') === 'auto';
		    return (
		        <Menu>
		            <MenuItem
		                text="Auto-select agent"
		                intent={isAuto ? "success" : "primary"}
		                {...(sharedDesignSystem?{selected:isAuto}:{active:isAuto})}
		                icon={isAuto ? "tick" : "automatic-updates"}
		                labelElement={isAuto ? <Tag minimal intent="success">On</Tag> : null}
		                data-testid="chat-composer-auto-agent"
		                shouldDismissPopover={false}
		                onClick={(e) => {
		                    try { e?.preventDefault?.(); } catch (_) {}
		                    try { e?.stopPropagation?.(); } catch (_) {}
		                    if (!isAuto) {
		                        onChange?.('auto');
		                        return
		                    }

		                    // Turning auto off: revert to the last manual agent when available,
		                    // otherwise fall back to the first listed agent.
		                    const fallback = String(lastManualAgentRef.current || '').trim();
		                    if (fallback) {
		                        onChange?.(fallback);
		                        return
		                    }
		                    const first = filtered.length ? String(filtered[0]?.value ?? filtered[0]?.id ?? '').trim() : '';
		                    if (first) onChange?.(first);
		                }}
		            />
		            <MenuDivider title="Manual agents" />
		            {filtered.map((opt) => {
		                const val = String(opt?.value ?? opt?.id ?? '');
		                if (!val) return null;
		                const label = String(opt?.label ?? val);
		                const checked = String(currentValue || '') === val;
		                return (
		                    <MenuItem
		                        key={val}
		                        text={label}
		                        {...(sharedDesignSystem?{selected:checked,icon:isAuto?'lock':undefined}:{icon:checked?'tick':isAuto?'lock':'blank'})}
		                        disabled={isAuto}
		                        shouldDismissPopover={false}
		                        onClick={() => {
		                            lastManualAgentRef.current = val;
		                            onChange?.(val);
		                            close(false);
		                        }}
		                    />
		                );
		            })}
		        </Menu>
		    );
		};

    const handleChipClick = (chip) => {
	    const handled = onChipClick?.(chip);
	    if (handled) return;
	    const id = String(chip?.id || '');
	    if (id === 'tools') setBundlesOpen(true);
	    if (id === 'agent') setAgentOpen(true);
	    if (id === 'model') setModelOpen(true);
	    if (id === 'reasoningEffort') setReasoningOpen(true);
	};

    const handleChipClear = (chip) => {
        const handled = onChipClear?.(chip);
        if (handled) return;
    };

    const effectiveQueuedTurns = Array.isArray(queuedTurns) ? queuedTurns : [];
    const effectiveQueueCount = (typeof queueCount === 'number' && !Number.isNaN(queueCount))
        ? queueCount
        : effectiveQueuedTurns.length;

	const toolsSummary = (toolsArr) => {
	    const tools = Array.isArray(toolsArr) ? toolsArr.map(t => String(t || '')).filter(Boolean) : [];
	    if (!tools.length) return '';
	    if (tools.length <= 2) return tools.join(', ');
	    return `${tools.length} tools`;
	};

	const updateSelectedBundles = (nextBundleIDs) => {
	    const desiredBundleIDs = new Set((Array.isArray(nextBundleIDs) ? nextBundleIDs : []).map(normalizeString).filter(Boolean));
	    const unknownSelectedTools = (Array.isArray(selectedTools) ? selectedTools : [])
	        .map(normalizeString)
	        .filter(Boolean)
	        .filter(t => !bundleCatalog.toolToBundle.has(t));

	    const tools = [];
	    for (const bundleID of desiredBundleIDs) {
	        const bundle = bundleCatalog.byId.get(bundleID);
	        if (!bundle) continue;
	        for (const tool of (Array.isArray(bundle.tools) ? bundle.tools : [])) {
	            const toolName = normalizeString(tool);
	            if (toolName) tools.push(toolName);
	        }
	    }
	    updateSelectedTools(Array.from(new Set([...tools, ...unknownSelectedTools])));
	};

	    const openBundlesDialog = () => {
		    setBundlesMenuOpen(false);
		    setBundlesOpen(true);
		};

		const bundlesMenu = (
		    <Menu>
		        <MenuItem
		            text="Auto tools"
		            intent={autoSelectTools ? "success" : "primary"}
		            {...(sharedDesignSystem?{selected:!!autoSelectTools}:{active:!!autoSelectTools})}
		            icon={autoSelectTools ? "tick" : "automatic-updates"}
		            labelElement={autoSelectTools ? <Tag minimal intent="success">On</Tag> : null}
		            data-testid="chat-composer-auto-tools"
		            shouldDismissPopover={false}
		            onClick={() => onAutoSelectToolsChange?.(!autoSelectTools)}
		        />
		        <MenuDivider title="Manual toolsets" />
		        {selectedBundleIDs.length === 0 ? (
		            <MenuItem disabled text={autoSelectTools ? "Toolsets disabled while Auto tools is on" : "No toolsets selected"} />
		        ) : (
		            selectedBundleIDs.map((bundleID) => {
		                const bundle = bundleCatalog.byId.get(bundleID);
		                if (!bundle) return null;
		                return (
		                    <MenuItem
		                        key={bundle.id}
		                        icon={autoSelectTools ? "lock" : "tick"}
		                        text={bundle.label}
		                        shouldDismissPopover={false}
		                        disabled={!!autoSelectTools}
		                        onClick={() => {
		                            const nextIDs = selectedBundleIDs.filter(id => id !== bundle.id);
		                            updateSelectedBundles(nextIDs);
		                        }}
		                    />
		                );
		            }).filter(Boolean)
		        )}
		        <MenuItem icon="more" text="Add toolsets…" onClick={openBundlesDialog} disabled={!!autoSelectTools} />
		    </Menu>
		);

	const selectedBundlesSummary = () => {
	    if (!selectedBundleIDs.length) return '';
	    const labels = selectedBundleIDs
	        .map((id) => bundleCatalog.byId.get(id)?.label || id)
	        .filter(Boolean);
	    if (labels.length <= 2) return labels.join(', ');
	    return `${labels.length} toolsets`;
	};

    const visibleQueuedTurns = queueOpen ? effectiveQueuedTurns : effectiveQueuedTurns.slice(0, 2);
    const queueHasMore = effectiveQueuedTurns.length > 2;

    const queueTray = effectiveQueueCount > 0 ? (
        <div className="composer-queue-tray" data-testid="chat-composer-queue-tray">
            {visibleQueuedTurns.map((t, idx) => {
                const id = String(t?.id || '');
                if (!id) return null;
                const preview = String(t?.preview || '').trim() || id;
                const stateLabel = queueRunning && idx === 0 ? 'Next' : 'Queued';
                const canUp = idx > 0;
                const canDown = idx < (effectiveQueuedTurns.length - 1);
                return (
                    <div className="composer-queue-item" key={id} data-testid={`chat-composer-queue-item-${id}`}>
                        <div className={`composer-queue-item-state${queueRunning && idx === 0 ? ' is-next' : ''}`}>
                            <span className="composer-queue-item-state-dot" aria-hidden="true" />
                            <span {...(documentAppearance ? typographyProps('metadata') : {})} className="composer-queue-item-state-label">{stateLabel}</span>
                        </div>
                        <div className="composer-queue-item-main">
                            <div className="composer-queue-item-icon" aria-hidden="true">{documentAppearance ? <Icon icon="lucide:corner-down-right"/> : '↳'}</div>
                            <div {...(documentAppearance ? typographyProps('body') : {})} className="composer-queue-item-preview" title={preview}>{preview}</div>
                        </div>
                        <div className="composer-queue-item-actions">
                            <Button
                                small
                                minimal
                                className="composer-queue-action composer-queue-action-primary"
                                disabled={!queueRunning}
                                onClick={(e) => { e.preventDefault(); onQueueSteer?.(t); }}
                            >
                                Steer
                            </Button>
                            <Button
                                small
                                minimal
                                icon="trash"
                                aria-label="Remove queued request"
                                className="composer-queue-action"
                                onClick={(e) => { e.preventDefault(); onQueueCancel?.(t); }}
                            />
                            <Popover
                                content={(
                                    <Menu>
                                        <MenuItem
                                            text="Move up"
                                            icon="arrow-up"
                                            disabled={!canUp}
                                            onClick={() => onQueueMove?.(t, 'up')}
                                        />
                                        <MenuItem
                                            text="Move down"
                                            icon="arrow-down"
                                            disabled={!canDown}
                                            onClick={() => onQueueMove?.(t, 'down')}
                                        />
                                        <MenuItem
                                            text="Edit"
                                            icon="edit"
                                            onClick={() => openQueueEdit(t)}
                                        />
                                    </Menu>
                                )}
                                placement="top-end"
                            >
                                <Button
                                    small
                                    minimal
                                    icon="more"
                                    aria-label="Queued request actions"
                                    className="composer-queue-action"
                                    onClick={(e) => e.preventDefault()}
                                />
                            </Popover>
                        </div>
                    </div>
                );
            })}
            {queueHasMore ? (
                <div className="composer-queue-footer">
                    <Button
                        small
                        minimal
                        className="composer-queue-toggle"
                        onClick={(e) => {
                            e.preventDefault();
                            setQueueOpen((value) => !value);
                        }}
                    >
                        {queueOpen ? 'Show less' : `${effectiveQueueCount - visibleQueuedTurns.length} more`}
                    </Button>
                </div>
            ) : null}
        </div>
    ) : null;

    const queuePopover = (
        <div style={{ padding: 8, minWidth: 380, maxWidth: 520 }} data-testid="chat-queue-popover">
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Queued turns</div>
            {effectiveQueuedTurns.length === 0 ? (
                <div style={{ opacity: 0.75, padding: 6 }}>Queue is empty</div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 320, overflow: 'auto' }}>
                    {effectiveQueuedTurns.map((t, idx) => {
                        const id = String(t?.id || '');
                        if (!id) return null;
                        const preview = String(t?.preview || '').trim();
                        const o = t?.overrides || {};
                        const agent = String(o?.agent || '').trim();
                        const model = String(o?.model || '').trim();
                        const tools = toolsSummary(o?.tools);
                        const canUp = idx > 0;
                        const canDown = idx < (effectiveQueuedTurns.length - 1);
                        return (
                            <div
                                key={id}
                                style={{ border: "1px solid var(--forge-border-color, rgba(16,22,26,0.15))", borderRadius: 8, padding: 8, display: 'flex', gap: 8 }}
                                data-testid={`chat-queue-item-${id}`}
                            >
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 4 }}>{preview || id}</div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                        {agent ? <Tag minimal>Agent: {agent}</Tag> : null}
                                        {model ? <Tag minimal>Model: {model}</Tag> : null}
                                        {tools ? <Tag minimal>Tools: {tools}</Tag> : null}
                                    </div>
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                    <Button
                                        minimal
                                        small
                                        intent="primary"
                                        disabled={disabled}
                                        data-testid={`chat-queue-steer-${id}`}
                                        onClick={(e) => { e.preventDefault(); onQueueSteer?.(t); }}
                                    >
                                        Steer
                                    </Button>
                                    <Button
                                        icon="edit"
                                        minimal
                                        small
                                        disabled={disabled}
                                        data-testid={`chat-queue-edit-${id}`}
                                        onClick={(e) => { e.preventDefault(); openQueueEdit(t); }}
                                    />
                                    <Button
                                        icon="chevron-up"
                                        minimal
                                        small
                                        disabled={!canUp}
                                        data-testid={`chat-queue-up-${id}`}
                                        onClick={(e) => { e.preventDefault(); onQueueMove?.(t, 'up'); }}
                                    />
                                    <Button
                                        icon="chevron-down"
                                        minimal
                                        small
                                        disabled={!canDown}
                                        data-testid={`chat-queue-down-${id}`}
                                        onClick={(e) => { e.preventDefault(); onQueueMove?.(t, 'down'); }}
                                    />
                                    <Button
                                        icon="cross"
                                        minimal
                                        small
                                        intent="danger"
                                        data-testid={`chat-queue-cancel-${id}`}
                                        onClick={(e) => { e.preventDefault(); onQueueCancel?.(t); }}
                                    />
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );

    const topPad = (attachments && attachments.length) ? Math.min(12 + attachments.length * 22, 100) : 12;
    const leftIcons = (showUpload ? 1 : 0) + (showSettings ? 1 : 0);
    const rightIcons = 1 + (showMic ? 1 : 0); // send/abort + optional mic
    const attachmentsLeft = 6 + 30 * leftIcons; // align with absolute left controls (6 + 30px per icon)
    const textPadLeft = 12 + 32 * leftIcons;    // base 12 + 32px per icon for inner padding
    const textPadRight = 32 + (rightIcons - 1) * 36; // allow room for mic + send
    const attachmentsRight = 40 + (rightIcons - 1) * 36; // overlay space for right-side icons

    const renderComposerInput = ({ style, className, documentAppearance = false, describedBy } = {}) => (
        InputComponent ? (
            <InputComponent
                {...(documentAppearance ? typographyProps('body') : {})}
                appearance={documentAppearance ? 'document' : undefined}
                value={draft}
                onChange={(next) => { updateDraft(next); updateHistorySuggestions(next); }}
                onFocus={openHistoryOnFocus}
                onBlur={closeHistory}
                data-testid="chat-composer-input"
                aria-label="Message"
                aria-describedby={describedBy}
                className={className}
                placeholder="Type your message…"
                disabled={disabled}
                onKeyDown={handleComposerKeyDown}
                onValidityChange={setInputInvalid}
                onValueResolver={(resolver) => { inputValueResolverRef.current = resolver; }}
                multiline
                autoResize={documentAppearance ? false : autoResize}
                rows={documentAppearance ? 1 : undefined}
                style={style}
                {...inputProps}
            />
        ) : (
            <TextArea
                fill
                {...(documentAppearance ? typographyProps('body') : {})}
                placeholder="Type your message…"
                value={draft}
                autoResize={documentAppearance ? false : autoResize}
                rows={documentAppearance ? 1 : undefined}
                onChange={(e) => { const v = e.target.value; updateDraft(v); updateHistorySuggestions(v); }}
                onFocus={openHistoryOnFocus}
                onBlur={closeHistory}
                data-testid="chat-composer-input"
                aria-label="Message"
                aria-describedby={describedBy}
                className={className}
                style={style}
                disabled={disabled}
                onKeyDown={handleComposerKeyDown}
            />
        )
    );

	    const currentModelLabel = optionLabel(normalizedModelOptions, modelValue) || 'Model';
	    const currentAgentLabel = (() => {
	        const raw = optionLabel(normalizedAgentOptions, agentValue);
	        if (raw && raw !== '—') return raw;
	        const defaultOption = normalizedAgentOptions.find((opt) => !!opt?.default)
	            || normalizedAgentOptions.find((opt) => normalizeString(opt?.value ?? opt?.id).toLowerCase() !== 'auto');
	        return normalizeString(defaultOption?.label) || 'Agent';
	    })();
	    const agentButton = withTooltip(
	        <Button
	            minimal
	            small
	            disabled={disabled}
	            active={String(agentValue || '') === 'auto'}
	            data-testid="chat-composer-agent"
	            aria-label="Agent"
	            aria-expanded={agentOpen}
	            title={`Agent: ${currentAgentLabel}`}
	            className="composer-icon-btn composer-icon-btn--agent composer-icon-btn--labelText"
	            icon={<Icon name="lucide:circle-user" />}
	            text={currentAgentLabel}
	            onClick={(e) => { e.preventDefault(); setAgentOpen((v) => !v); }}
	        />,
	        `Agent: ${optionLabel(normalizedAgentOptions, agentValue)}`
	    );
	    const modelButton = withTooltip(
	        <Button
	            minimal
	            small
	            disabled={disabled}
	            data-testid="chat-composer-model"
	            aria-label="Model"
	            title={`Model: ${currentModelLabel}`}
	            className="composer-icon-btn composer-icon-btn--model composer-icon-btn--labelText"
	            icon={<Icon name="lucide:brain" />}
	            text={currentModelLabel}
	            onClick={(e) => { e.preventDefault(); setModelOpen((v) => !v); }}
	        />,
	        `Model: ${optionLabel(normalizedModelOptions, modelValue)}`
	    );
	    const toolsButton = withTooltip(
	        <Button
	            icon="wrench"
	            minimal
	            small
	            disabled={disabled}
	            active={!!autoSelectTools}
	            className="composer-icon-btn composer-icon-btn--tools"
	            data-testid="chat-composer-tools"
	            aria-label="Toolsets"
	            title="Toolsets"
	            onClick={(e) => { e.preventDefault(); setBundlesMenuOpen((v) => !v); }}
	        />,
	        autoSelectTools
	            ? 'Auto tools is on'
	            : (selectedBundleIDs.length ? `Toolsets: ${selectedBundlesSummary()}` : 'Toolsets')
	    );
	    const queueButton = (
	        <Button
	            minimal
	            small
	            disabled={disabled}
	            data-testid="chat-composer-queue-badge"
	            aria-label={`Queued: ${effectiveQueueCount}`}
	            title={`Queued: ${effectiveQueueCount}`}
	            onClick={(e) => { e.preventDefault(); setQueueOpen((v) => !v); }}
	        >
	            Queued: {effectiveQueueCount}
	        </Button>
	    );
	    const reasoningButton = (
	        <Button
	            minimal
	            small
	            disabled={disabled}
	            data-testid="chat-composer-reasoning"
	            icon={<Icon name="lucide:lightbulb" />}
	            className="composer-icon-btn composer-icon-btn--reasoning composer-icon-btn--labelText"
	            aria-label="Reasoning"
	            title={String(reasoningValue || '').trim() ? `Reasoning: ${reasoningValue}` : 'Reasoning: default'}
	            onClick={(e) => { e.preventDefault(); setReasoningOpen((v) => !v); }}
	        >
	            {String(reasoningValue || '').trim() ? `Reasoning: ${reasoningValue}` : 'Reasoning'}
	        </Button>
	    );

        if (documentAppearance) return <DocumentComposer renderInput={renderComposerInput} inputHostRef={inputHostRef}
            onSubmit={handleSubmit} draft={draft} attachments={attachments} onRemoveAttachment={onRemoveAttachment}
            uploads={uploads} onCancelUpload={onCancelUpload} onRetryUpload={onRetryUpload}
            disabled={disabled} inputInvalid={inputInvalid || uploads.some(isUnresolvedUpload)} showUpload={showUpload} onDropFiles={onDropFiles} onOpenAttach={onOpenAttach} onCaptureImage={onCaptureImage}
            showMic={showMic} micOn={micOn} toggleMic={toggleMic} showAbort={showAbortButton} onAbort={handleAbort}
            submitText={submitText} queueTray={queueTray} usageSummary={usageSummary} usageTooltip={usageTooltip}
            agentOptions={normalizedAgentOptions} agentValue={agentValue} onAgentChange={onAgentChange}
            modelOptions={normalizedModelOptions} modelValue={modelValue} onModelChange={onModelChange}
            reasoningOptions={reasoningOptions} reasoningValue={reasoningValue} onReasoningChange={onReasoningChange}
            autoSelectTools={autoSelectTools} onAutoSelectToolsChange={onAutoSelectToolsChange} hasToolsPicker={hasToolsPicker}
            openBundles={() => setBundlesOpen(true)} showSettings={showSettings} onOpenSettings={onOpenSettings}
            bundlesDialog={<>{queueEditor}<BundlesDialog isOpen={bundlesOpen} onClose={() => setBundlesOpen(false)} bundles={bundleCatalog.bundles}
                selectedBundleIDs={selectedBundleIDs} onChange={updateSelectedBundles} disabled={disabled || !!autoSelectTools}/></>}/>;

	    if (commandCenter) {
	        return (
	            <form className={`chat-composer flex flex-col gap-2${composerCollapsed ? " is-collapsed" : ""}`} onSubmit={handleSubmit} data-testid="chat-composer">
                    {queueEditor}
                    {queueTray}
	                <div className="composer-shell" data-testid="chat-composer-shell">
	                <div className="composer-bar" data-testid="chat-composer-bar">
	                    <div className="composer-bar-left">
                        {draft.length > 0 && <Button type="button" minimal small disabled={disabled} icon={<Icon name="lucide:circle-x" />} className="composer-icon-btn composer-icon-btn--clear" aria-label="Clear message" title="Clear message" onClick={() => setDraft('')} />}
                        <Button type="button" minimal small disabled={disabled} icon={composerCollapsed ? <Icon name="lucide:chevron-up" /> : <Icon name="lucide:chevron-down" />} className="composer-icon-btn composer-icon-btn--collapse" aria-label={composerCollapsed ? 'Expand composer' : 'Collapse composer'} title={composerCollapsed ? 'Expand composer' : 'Collapse composer'} aria-expanded={!composerCollapsed} onClick={() => setComposerCollapsed(value => !value)} />
                        {showUpload && withTooltip(
                            <Button
                                icon={<Icon name="lucide:image" />}
                                minimal
                                small
                                disabled={disabled}
                                className="composer-icon-btn composer-icon-btn--attach"
                                data-testid="chat-composer-attach"
                                aria-label={uploadTooltip === 'upload' ? 'Add photos or files' : uploadTooltip}
                                title={uploadTooltip === 'upload' ? 'Add photos or files' : uploadTooltip}
                                onClick={(e) => { e.preventDefault(); onOpenAttach?.(); }}
                            />,
	                            uploadTooltip
	                        )}
                        {showUpload && typeof onCaptureImage === 'function' && <CameraCapture disabled={disabled} onCapture={onCaptureImage}/>}
	                        {Array.isArray(normalizedAgentOptions) && normalizedAgentOptions.length > 0 && (
	                            renderStablePopover({
	                                open: agentOpen,
	                                content: agentMenu(normalizedAgentOptions, agentValue, onAgentChange, setAgentOpen),
	                                onInteraction: (open) => setAgentOpen(open),
	                                closeOnContentClick: false,
	                                placement: 'bottom-start',
	                                button: agentButton,
	                            })
                        )}
                        {Array.isArray(normalizedModelOptions) && normalizedModelOptions.length > 0 && (
                            renderStablePopover({
                                open: modelOpen,
                                content: optionMenu(
                                    normalizedModelOptions,
                                    modelValue,
                                    onModelChange,
                                    setModelOpen
                                ),
                                onInteraction: (open) => setModelOpen(open),
                                placement: 'bottom-start',
                                button: modelButton,
                            })
                        )}
	                        {hasToolsPicker && (showTools || commandCenter) && (
	                            renderStablePopover({
	                                open: bundlesMenuOpen,
	                                content: bundlesMenu,
	                                onInteraction: (open) => setBundlesMenuOpen(open),
	                                placement: 'top-start',
	                                button: toolsButton,
	                            })
	                        )}
	                    </div>

                    <div className="composer-bar-center">
                        {usageSummary ? withTooltip(
                            <div className="composer-usage" data-testid="chat-composer-usage">
                                {usageSummary}
                            </div>,
                            usageTooltip
                        ) : null}
                    </div>

                    <div className="composer-bar-right">
                        {(commandCenter && effectiveQueueCount > 0) && (
                            renderStablePopover({
                                open: queueOpen,
                                content: queuePopover,
                                onInteraction: (open) => setQueueOpen(open),
                                placement: 'top-end',
                                button: queueButton,
                            })
                        )}
                        {Array.isArray(reasoningOptions) && reasoningOptions.length > 0 && (
                            renderStablePopover({
                                open: reasoningOpen,
                                content: optionMenu(reasoningOptions, reasoningValue, onReasoningChange, setReasoningOpen),
                                onInteraction: (open) => setReasoningOpen(open),
                                placement: 'bottom-end',
                                button: reasoningButton,
                            })
                        )}

                        {showSettings && withTooltip(
                            <Button
                                icon="cog"
                                minimal
                                small
                                disabled={disabled}
                                className="composer-icon-btn composer-icon-btn--settings"
                                data-testid="chat-composer-settings"
                                aria-label={settingsTooltip || "Settings"}
                                title={settingsTooltip || "Settings"}
                                onClick={(e) => { e.preventDefault(); onOpenSettings?.(); }}
                            />,
                            settingsTooltip
                        )}

                        {showMic && withTooltip(
                            <Button
                                minimal
                                small
                                disabled={disabled}
                                className={`composer-icon-btn composer-icon-btn--mic ${micOn ? 'composer-icon-btn--micOn' : ''}`}
                                data-testid="chat-composer-mic"
                                aria-pressed={micOn}
                                aria-label={micTooltip || (micOn ? 'Disable mic' : 'Enable mic')}
                                title={micTooltip || (micOn ? 'Disable mic' : 'Enable mic')}
                                onClick={(e) => { e.preventDefault(); toggleMic(); }}
                            >
                                {micOn ? <Icon name="lucide:square" /> : <Icon name="lucide:mic" />}
                            </Button>,
                            micTooltip
                        )}

                        {showAbortButton && withTooltip(
                            <Button
                                icon={abortIconEl}
                                minimal
                                intent="danger"
                                data-testid="chat-composer-abort"
                                aria-label={abortTooltip || "Terminate"}
                                title={abortTooltip || "Terminate"}
                                onClick={handleAbort}
                                disabled={false}
                                type="button"
                            >
                                Abort
                            </Button>,
                            abortTooltip
                        )}

                        {withTooltip(
                            <Button
                                icon={submitIconEl}
                                minimal
                                intent="primary"
                                className="composer-send-action"
                                data-testid="chat-composer-send"
                                aria-label={sendTooltip || submitText}
                                title={sendTooltip || submitText}
                                type="submit"
                                disabled={actionDisabled || inputInvalid}
                                loading={disabled}
                            >
                                {submitText}
                            </Button>,
                            sendTooltip
                        )}
                    </div>
                </div>

	                {hasToolsPicker && (showTools || commandCenter) && (
	                    <BundlesDialog
	                        isOpen={bundlesOpen}
	                        onClose={() => setBundlesOpen(false)}
	                        bundles={bundleCatalog.bundles}
	                        selectedBundleIDs={selectedBundleIDs}
	                        onChange={(ids) => updateSelectedBundles(ids)}
	                        disabled={disabled || !!autoSelectTools}
	                    />
	                )}

                {Array.isArray(visibleChips) && visibleChips.length > 0 && (
                    <div className="composer-chips" data-testid="chat-composer-chips">
                        {visibleChips.map((chip) => {
                            const id = String(chip?.id || '');
                            if (!id) return null;
                            const label = String(chip?.label || id);
                            const value = String(chip?.value || '');
                            const clearable = chip?.clearable !== false;
                            const text = value ? `${label}: ${value}` : label;
                            return (
                                <Tag
                                    key={id}
                                    minimal
                                    interactive
                                    onClick={() => handleChipClick(chip)}
                                    onRemove={clearable ? (() => handleChipClear(chip)) : undefined}
                                    data-testid={`chat-chip-${id}`}
                                >
                                    {text}
                                </Tag>
                            );
                        })}
                    </div>
                )}

                {attachments && attachments.length > 0 && (
                    <div className="composer-attachments-inline" data-testid="chat-attachments">
                        {attachments.map((att, idx) => (
                            <Tag
                                key={`${att.name}-${idx}`}
                                minimal
                                onRemove={() => onRemoveAttachment?.(idx)}
                                data-testid={`chat-attachment-${idx}`}
                            >
                                {att.name}
                            </Tag>
                        ))}
                    </div>
                )}

                <div className="composer-input-wrap" style={{ position: 'relative', width: '100%' }}>
                    {renderComposerInput({
                        className: "composer-textarea",
                        style: {
                            borderRadius: 12,
                            resize: "none",
                            minHeight: 40,
                            maxHeight: `${composerMaxHeightPx(maxRows, 12)}px`,
                            overflowY: autoResize ? 'auto' : undefined,
                        },
                    })}
                    {historyOpen && (
                        <ul
                            className="composer-history-dropdown"
                            data-testid="chat-composer-history"
                            style={{
                                position: 'absolute',
                                left: 0,
                                right: 0,
                                top: '100%',
                                margin: 0,
                                marginTop: 4,
                                padding: '4px 0',
                                listStyle: 'none',
                                background: 'var(--bp4-background-color, #fff)',
                                border: '1px solid var(--bp4-border-color, #ccc)',
                                borderRadius: 8,
                                boxShadow: "0 2px 8px color-mix(in srgb, var(--forge-text, rgb(0 0 0)) 15%, transparent)",
                                maxHeight: 240,
                                overflowY: 'auto',
                                zIndex: 100,
                                pointerEvents: historySuggestions.length === 0 ? 'none' : 'auto',
                            }}
                        >
                            {historySuggestions.length === 0 ? (
                                <li style={{ padding: '8px 12px', fontSize: 13, color: 'var(--bp4-text-muted-color, #666)' }}>
                                    No recent messages
                                </li>
                            ) : (
                                historySuggestions.map((text, i) => (
                                    <li
                                        key={`${i}-${(text || '').slice(0, 40)}`}
                                        style={{ padding: '6px 12px', cursor: 'pointer', fontSize: 13 }}
                                        onMouseDown={(e) => { e.preventDefault(); onSelectHistoryItem(text); }}
                                        role="option"
                                    >
                                        {(text || '').slice(0, 200)}{(text || '').length > 200 ? '…' : ''}
                                    </li>
                                ))
                            )}
                        </ul>
                    )}
                </div>
                </div>
            </form>
        );
    }

    return (
        <form className="chat-composer flex flex-col gap-1" onSubmit={handleSubmit} data-testid="chat-composer">
            {queueEditor}
            <div className="flex w-full items-start">
                <div className="composer-wrapper composer-input-wrap" style={{ flex: 1, minWidth: 0 }}>
                    {showUpload && (
                        withTooltip(
                            <Button
                                icon="plus"
                                minimal
                                small
                                className="composer-attach composer-icon-btn composer-icon-btn--attach"
                                data-testid="chat-composer-attach"
                                disabled={disabled}
                                title={uploadTooltip}
                                aria-label={uploadTooltip}
                                onClick={(e) => { e.preventDefault(); onOpenAttach?.(); }}
                            />,
                            uploadTooltip
                        )
                    )}
                    {showSettings && (
                        withTooltip(
                            <Button
                                icon="cog"
                                minimal
                                small
                                className="composer-attach composer-icon-btn composer-icon-btn--settings"
                                style={{ left: showUpload ? 36 : 6 }}
                                data-testid="chat-composer-settings"
                                disabled={disabled}
                                aria-label={settingsTooltip || "Settings"}
                                title={settingsTooltip || "Settings"}
                                onClick={(e) => { e.preventDefault(); onOpenSettings?.(); }}
                            />,
                            settingsTooltip
                        )
                    )}
                    {attachments && attachments.length > 0 && (
                        <div
                            className="composer-attachments"
                            style={{ left: attachmentsLeft, right: attachmentsRight }}
                            data-testid="chat-attachments"
                        >
                            <table style={{ width: '100%', tableLayout: 'fixed' }}>
                                <colgroup>
                                    <col style={{ width: '28px' }} />
                                    <col />
                                </colgroup>
                                <tbody>
                                {attachments.map((att, idx) => (
                                    <tr key={`${att.name}-${idx}`}>
                                        <td style={{ padding: '2px 0' }}>
                                            <Button
                                                minimal
                                                small
                                                icon="cross"
                                                onClick={() => onRemoveAttachment?.(idx)}
                                                aria-label={`Remove ${att.name}`}
                                                data-testid={`chat-attachment-remove-${idx}`}
                                            />
                                        </td>
                                        <td style={{ padding: '2px 0' }}>
                                            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                {att.name}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                                </tbody>
                            </table>
                        </div>
                    )}

                    <div style={{ position: 'relative', width: '100%' }}>
                        {renderComposerInput({
                            style: {
                                borderRadius: 14,
                                resize: "none",
                                minHeight: 40,
                                maxHeight: `${composerMaxHeightPx(maxRows, topPad)}px`,
                                overflowY: autoResize ? 'auto' : undefined,
                                paddingRight: textPadRight,
                                paddingLeft: textPadLeft,
                                paddingTop: topPad,
                            },
                        })}
                        {historyOpen && (
                            <ul
                                className="composer-history-dropdown"
                                data-testid="chat-composer-history"
                                style={{
                                    position: 'absolute',
                                    left: 0,
                                    right: 0,
                                    top: '100%',
                                    margin: 0,
                                    marginTop: 4,
                                    padding: '4px 0',
                                    listStyle: 'none',
                                    background: 'var(--bp4-background-color, #fff)',
                                    border: '1px solid var(--bp4-border-color, #ccc)',
                                    borderRadius: 8,
                                    boxShadow: "0 2px 8px color-mix(in srgb, var(--forge-text, rgb(0 0 0)) 15%, transparent)",
                                    maxHeight: 240,
                                    overflowY: 'auto',
                                    zIndex: 100,
                                    pointerEvents: historySuggestions.length === 0 ? 'none' : 'auto',
                                }}
                            >
                                {historySuggestions.length === 0 ? (
                                    <li style={{ padding: '8px 12px', fontSize: 13, color: 'var(--bp4-text-muted-color, #666)' }}>
                                        No recent messages
                                    </li>
                                ) : (
                                    historySuggestions.map((text, i) => (
                                        <li
                                            key={`${i}-${(text || '').slice(0, 40)}`}
                                            style={{ padding: '6px 12px', cursor: 'pointer', fontSize: 13 }}
                                            onMouseDown={(e) => { e.preventDefault(); onSelectHistoryItem(text); }}
                                            role="option"
                                        >
                                            {(text || '').slice(0, 200)}{(text || '').length > 200 ? '…' : ''}
                                        </li>
                                    ))
                                )}
                            </ul>
                        )}
                    </div>

                    {showMic && withTooltip(
                        <Button
                            minimal
                            className={`composer-mic composer-icon-btn composer-icon-btn--mic ${micOn ? 'composer-icon-btn--micOn' : ''}`}
                            style={{ width: 28, height: 28, right: 44 }}
                            onClick={(e) => { e.preventDefault(); toggleMic(); }}
                            disabled={disabled}
                            data-testid="chat-composer-mic"
                            aria-pressed={micOn}
                            aria-label={micTooltip || (micOn ? 'Disable mic' : 'Enable mic')}
                            title={micTooltip || (micOn ? 'Disable mic' : 'Enable mic')}
                        >
                            {micOn ? <Icon name="lucide:square" /> : <Icon name="lucide:mic" />}
                        </Button>,
                        micTooltip
                    )}

                    {/* Single action button: send by default or abort when showAbort */}
                    {withTooltip(
                        <Button
                            icon={terminateOverridesSubmit ? abortIconEl : submitIconEl}
                            minimal
                            intent={terminateOverridesSubmit ? "danger" : "primary"}
                            className="composer-send"
                            data-testid={terminateOverridesSubmit ? "chat-composer-abort" : "chat-composer-send"}
                            style={{
                                width: 32,
                                height: 32,
                                borderRadius: 9999,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}
                            aria-label={terminateOverridesSubmit ? (abortTooltip || "Terminate") : (sendTooltip || submitText)}
                            title={terminateOverridesSubmit ? (abortTooltip || "Terminate") : (sendTooltip || submitText)}
                            {...( 
                                terminateOverridesSubmit
                                    ? { onClick: handleAbort, disabled: false, type: "button" }
                                    : {
                                          type: "submit",
                                          disabled: actionDisabled || inputInvalid,
                                          loading: disabled,
                                      }
                            )}
                        />,
                        terminateOverridesSubmit ? abortTooltip : sendTooltip
                    )}
                </div>
            </div>

            {/* no external attach row; plus icon lives inside the input */}
        </form>
    );
}
