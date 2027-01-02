import {anchoredPopoverProps, dropdownMenuPopoverProps} from '../../components/anchoredPopoverProps.js';
import '../../components/popover.css';
import SharedIcon from '../../components/Icon.jsx';
import {useRegisteredControlActions} from '../../runtime/useRegisteredControlActions.js';
import {isLiveControlVisible,validateWidgetControlValue} from '../../core/ui/controlActions.js';
import Typography, {typographyProps} from '../../components/Typography.jsx';
import ForgeButton from '../../components/Button.jsx';
import FilePicker from '../../components/FilePicker.jsx';
import Popover from '../../components/Popover.jsx';
import {calendarComponents} from './CalendarDropdown.jsx';
import {useForgeTheme, usesSharedDesignSystem} from '../../components/ThemeBoundary.jsx';
import {isSelectFocusRestore, preserveSelectExternalFocus} from './selectCloseFocus.js';
import {inheritFieldTrackSelectTokens} from './selectPortalTokens.js';
import SwitchControl from '../../components/SwitchControl.jsx';
import ForgeFormGroup from './ForgeFormGroup.jsx';
import InlineInputSelector from './InlineInputSelector.jsx';
import './adornedInput.css';
import '@blueprintjs/datetime2/lib/css/blueprint-datetime2.css';
import './theme.css';
/* -------------------------------------------------------------------------
 * Blueprint Pack – Phase 2
 * -------------------------------------------------------------------------
 * Registers a minimal text input widget with the new widget runtime.  This
 * proves the end-to-end flow while other controls stay on the legacy
 * ControlRenderer.
 * ---------------------------------------------------------------------- */

import React from 'react';
import {batch} from '@preact/signals-react';
import {useSignals} from '@preact/signals-react/runtime';
import {fileToMCPBlob} from './fileBlob.js';
import {beginFileSelection, currentFileRead, finishFileRead} from '../../runtime/formFileSelection.js';
import {createPortal, flushSync} from 'react-dom';
import {
    InputGroup,
    mergeRefs,
    Checkbox,
    Switch,
    Button,
    Icon,
    Menu,
    MenuItem,
    OverflowList,
    Tag,
    TextArea,
    RadioGroup,
    Radio,
    ProgressBar,
    Label,
    AnchorButton,
} from '@blueprintjs/core';
import TextLookup from './TextLookup.jsx';
import Select, {MultiSelect} from '../../components/Select.jsx';
import { DateInput3 } from '@blueprintjs/datetime2';
import { NumericInput } from '@blueprintjs/core';

import PrettyJson from '../../components/PrettyJson.jsx';
import SchemaExplorer from '../../widgets/SchemaExplorer.jsx';

import { registerWidget } from '../../runtime/widgetRegistry.jsx';
import { registerEventAdapter } from '../../runtime/binding.js';
import { registerClassifier } from '../../runtime/widgetClassifier.js';
import { buildDateProps } from './dateUtils.js';
import { normalizeDateInputValue, parseCivilDateInput, serializeDateInputValue } from './civilDate.js';
import { registerWrapper } from '../../runtime/wrapperRegistry.js';
import TreeMultiSelect from '../../components/TreeMultiSelect.jsx';
import MarkdownView from '../../components/MarkdownView.jsx';
import MarkdownEditor from '../../components/MarkdownEditor.jsx';
import { formatDisplayValue, isDisplayValuePresent, mapDisplayValue, resolveEmptyDisplayText } from '../../utils/formatValue.js';
import { resolveLinkTarget } from '../../utils/linkTarget.js';
import { permittedOptions } from './permittedOptions.js';
import {normalizeMultiValues} from '../../runtime/optionFilter.js';
import ChipList from '../../components/ChipList.jsx';
import ContentCarousel from '../../components/content/ContentCarousel.jsx';
import CardRail from '../../components/content/CardRail.jsx';
import CardRailGroup from '../../components/content/CardRailGroup.jsx';
import FilterChips from '../../components/content/FilterChips.jsx';
import {currencyInputIcon} from '../../utils/currency.js';
import MediaPreviewPopover from '../../components/MediaPreviewPopover.jsx';
import MediaPreview from '../../components/MediaPreview.jsx';
import ArrayFields from '../../components/primitives/ArrayFields.jsx';
import {formatPercentFraction2Input, parsePercentFraction2Input} from './percentFractionInput.js';
import {resolveSelector} from '../../utils/selector.js';
import {normalizeLifetimeStart, resolveDateRangePreset, resolveDateRangePresetSyncPatch} from './dateRangePreset.js';
import {commitSelectOption, isSelectOptionDisabled} from './selectOptionModel.js';
import {resolveNumericInputMinorStepSize} from './numericInputSteps.js';

const numericInputValue = (valueAsNumber, valueAsString, nullable) => {
    const text = String(valueAsString ?? '').trim();
    if (!text || text === 'NaN') return nullable ? null : '';
    return Number.isFinite(valueAsNumber) ? valueAsNumber : text;
};

function DecimalAmountInput({
    value, nullable, onValueChange, onBlur,
    parseAmount = numericInputValue, formatAmount = amount => amount ?? '', ...props
}) {
    const [editingAmount, setEditingAmount] = React.useState(null);
    const displayedAmount = editingAmount && Object.is(editingAmount.value, value)
        ? editingAmount.text
        : formatAmount(value);

    return <NumericInput
        {...props}
        value={displayedAmount}
        onValueChange={(number, text) => {
            const next = parseAmount(number, text, nullable);
            setEditingAmount({value: next, text});
            onValueChange?.(next);
        }}
        onBlur={event => {
            if (!isSelectFocusRestore(event)) setEditingAmount(null);
            onBlur?.(event);
        }}
    />;
}

/* ------------------------ Widget implementation ----------------------- */

const mergeClassNames = (...classNames) => classNames.filter(Boolean).join(' ') || undefined;

const isFieldTrackControl = (value) => value === true || value === 'true';

const resolveFieldTrackFill = (fieldTrackControl, fill) => (
    isFieldTrackControl(fieldTrackControl) && fill === undefined ? true : fill
);

const defaultSelectItemPredicate = (query, item, _index, exactMatch = false) => {
    const normalizedQuery = String(query || '').trim().toLocaleLowerCase();
    if (!normalizedQuery) return true;
    const candidates = [item?.label, item?.value, item?.secondary]
        .filter((candidate) => candidate !== undefined && candidate !== null)
        .map((candidate) => String(candidate).toLocaleLowerCase());
    return exactMatch
        ? candidates.some((candidate) => candidate === normalizedQuery)
        : candidates.some((candidate) => candidate.includes(normalizedQuery));
};

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

export function TextInput({ value = '', onChange, readOnly, fill, leftIcon, inputRef, rightElement, className,
    context, phoneCountries, urlProtocol, ...rest }) {
    const themed = usesSharedDesignSystem(useForgeTheme());
    const resolvedFill = resolveFieldTrackFill(rest['data-forge-field-track-control'], fill);
    const countries = permittedOptions(phoneCountries, context).filter(item => item?.code);
    const [countryCode, setCountryCode] = React.useState('');
    const country = countries.find(item => item.code === countryCode) || countries[0];
    const protocol = urlProtocol === 'https://' ? urlProtocol : '';
    const text = String(value ?? '');
    const nativeUrl = rest.type === 'url';
    const hasProtocol = URL_SCHEME.test(text);
    const splitProtocol = protocol && !nativeUrl && text.toLowerCase().startsWith(protocol);
    const showProtocol = protocol && (!text || (!nativeUrl && (!hasProtocol || splitProtocol)));
    const displayValue = splitProtocol ? text.slice(protocol.length) : value;
    const maxLength = showProtocol && !nativeUrl && Number.isInteger(rest.maxLength)
        ? Math.max(0, rest.maxLength - protocol.length) : rest.maxLength;
    const changeValue = next => {
        onChange?.(protocol && next.trim() && !URL_SCHEME.test(next.trim()) ? protocol + next.trimStart() : next);
    };
    const resolvedLeftIcon = typeof leftIcon === 'string' && leftIcon
        ? <SharedIcon name={leftIcon} className="bp6-icon"/> : leftIcon;
    const fieldRef = React.useRef(null);
    const mergedInputRef = React.useMemo(() => mergeRefs(inputRef, fieldRef), [inputRef]);
    const ownsSearchClear = rest.type === 'search' && rightElement == null &&
        typeof onChange === 'function' && rest.onValueChange == null;
    const showSearchClear = ownsSearchClear && !rest.disabled && !readOnly && value != null && String(value) !== '';
    const clearSearch = () => {
        fieldRef.current?.focus();
        onChange('');
    };
    return (
        <InputGroup
            {...rest}
            className={mergeClassNames(className, ownsSearchClear && 'forge-text-search', (country || showProtocol) && 'forge-adorned-input')}
            inputRef={ownsSearchClear ? mergedInputRef : inputRef}
            fill={resolvedFill}
            leftIcon={resolvedLeftIcon}
            {...(country ? {
                type: 'tel', autoComplete: rest.autoComplete ?? 'tel', placeholder: country.placeholder || rest.placeholder,
                leftElement: <InlineInputSelector items={countries} code={country.code} label="Country"
                    placement="bottom-start" disabled={rest.disabled || readOnly} onSelect={item => setCountryCode(item.code)}/>,
            } : {})}
            {...(protocol ? {
                inputMode: 'url',
                maxLength,
                placeholder: rest.placeholder === protocol ? undefined : rest.placeholder,
                leftElement: showProtocol ? <span className="forge-input-protocol" aria-hidden="true">{protocol}</span> : rest.leftElement,
            } : {})}
            rightElement={showSearchClear
                ? <ForgeButton variant="ghost" size="compact" icon="lucide:x" hideLabel aria-label="Clear search" onClick={clearSearch}/>
                : rightElement}
            value={displayValue}
            onChange={event => changeValue(event.target.value)}
            readOnly={readOnly}
        />
    );
}

function BooleanPill({
    value = false,
    onChange,
    readOnly,
    disabled,
    item,
    ariaLabel,
    'aria-label': ariaLabelProp,
    'aria-labelledby': ariaLabelledBy,
    'aria-describedby': ariaDescribedBy,
    'aria-required': ariaRequired,
    'aria-invalid': ariaInvalid,
    'data-forge-widget': forgeWidget,
    'data-forge-control-id': forgeControlId,
    'data-forge-part': forgePart,
    'data-forge-field-track-control': fieldTrackControl,
    id,
    title,
}) {
    const checked = !!value;
    return (
        <button id={id} title={title} type="button" role="switch" aria-checked={checked}
            aria-label={ariaLabel || ariaLabelProp || item?.label || item?.name || 'Boolean value'}
            aria-labelledby={fieldTrackControl ? ariaLabelledBy : undefined}
            aria-describedby={fieldTrackControl ? ariaDescribedBy : undefined}
            aria-required={fieldTrackControl ? ariaRequired : undefined}
            aria-invalid={fieldTrackControl ? ariaInvalid : undefined}
            data-forge-widget={fieldTrackControl ? forgeWidget : undefined}
            data-forge-control-id={fieldTrackControl ? forgeControlId : undefined}
            data-forge-part={fieldTrackControl ? forgePart : undefined}
            data-forge-field-track-control={fieldTrackControl}
            className={`forge-boolean-pill${checked ? ' is-on' : ''}`}
            disabled={readOnly || disabled} onClick={() => onChange?.(!checked)}>
            <span className="forge-boolean-pill__track"><span className="forge-boolean-pill__thumb"/></span>
            <span>{checked ? 'Yes' : 'No'}</span>
        </button>
    );
}

const formatDateRangeDay = (value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return value;
    return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
    }).format(parsed);
};

// Tab enters Blueprint's calendar. React focus capture also sees the portalled
// calendar and its nested menus, so only dismiss after focus leaves all of them.
function CalendarInput({popoverProps, ...props}) {
    const [outside, setOutside] = React.useState(false);
    const frame = React.useRef(null);
    const cancel = React.useCallback(() => {
        if (frame.current !== null) cancelAnimationFrame(frame.current);
        frame.current = null;
    }, []);
    React.useEffect(() => cancel, [cancel]);
    const enter = () => {
        cancel();
        setOutside(false);
    };
    const leave = event => {
        // A pointer on a non-focusable day has no next target. Blueprint
        // owns selection and outside clicks, including escape and dismissal.
        if (!event.relatedTarget) return;
        cancel();
        frame.current = requestAnimationFrame(() => setOutside(true));
    };
    return <div className="forge-calendar-focus-boundary" onFocusCapture={enter} onBlurCapture={leave}>
        <DateInput3 {...props} popoverProps={outside ? {isOpen:false, ...popoverProps} : popoverProps}/>
    </div>;
}

// A preference can be shared by multiple open windows. Only the latest
// commit for that session and preference may finish an asynchronous write.
const pendingPresetCommits = new WeakMap();

export function DateRangePresetInput({
    value = '',
    onChange,
    options = [],
    readOnly,
    disabled,
    context,
    item,
    startField = 'customDateStart',
    endField = 'customDateEnd',
    granularityField = 'granularity',
    includePartialDataField = 'includePartialData',
    timePrecision,
    monthToDateFirstBrowserDayUsesLastCompletedHour,
    startTimeField,
    endTimeField,
    resolvedEndTimeField,
    lifetimeStart = '2026-01-01',
    lifetimeStartSelector = '',
    lifetimeEndSelector = '',
    minDate,
    timeZone = 'UTC',
    timeZoneSelector = '',
    presetApplyEnabled = false,
    customApplyEnabled = false,
    sessionPresetKey,
    customDisabledMessage = 'Custom dates are saved as a draft and do not refresh data yet.',
    range,
    onRangeChange,
    onPresetRequest,
    onDraftChange,
    presetPending = false,
}) {
    useSignals();
    const theme = useForgeTheme();
    const themedCalendar = usesSharedDesignSystem(theme);
    const controlled = range != null && typeof onRangeChange === 'function';
    const deferPreset = presetApplyEnabled && !controlled;
    const [open, setOpen] = React.useState(false);
    const [presetRequestError, setPresetRequestError] = React.useState('');
    const triggerRef = React.useRef(null);
    const [popupPosition, setPopupPosition] = React.useState({top:0,left:0});
    const updatePopupPosition = React.useCallback(() => {
        const rect = triggerRef.current?.getBoundingClientRect?.();
        if (!rect || typeof window === 'undefined') return;
        const width = Math.min(360, Math.max(280, window.innerWidth - 32));
        setPopupPosition({top:Math.min(rect.bottom+6,Math.max(16,window.innerHeight-430)),left:Math.max(16,Math.min(rect.right-width,window.innerWidth-width-16))});
    }, []);
    React.useLayoutEffect(() => {
        if (themedCalendar || !open || typeof window === 'undefined') return;
        updatePopupPosition();
        window.addEventListener('resize',updatePopupPosition);
        window.addEventListener('scroll',updatePopupPosition,true);
        return () => {window.removeEventListener('resize',updatePopupPosition);window.removeEventListener('scroll',updatePopupPosition,true);};
    }, [themedCalendar,open,updatePopupPosition]);
    const windowForm = controlled ? {[startField]: range.start, [endField]: range.end} : context?.signals?.windowForm?.value || {};
    const metrics = context?.signals?.metrics?.value || context?.signals?.metrics?.peek?.() || {};
    const resolvedTimeZone = timeZoneSelector
        ? resolveSelector(metrics, timeZoneSelector) || timeZone
        : timeZone;
    const hourly = !controlled && timePrecision === 'hour';
    const first = lifetimeStartSelector ? resolveSelector(metrics, lifetimeStartSelector) : lifetimeStart;
    const resolvedLifetimeStart = hourly ? first || lifetimeStart : normalizeLifetimeStart(first, lifetimeStart);
    const lifetimeEnd = lifetimeEndSelector ? resolveSelector(metrics, lifetimeEndSelector) : undefined;
    const start = String(windowForm[startField] || '');
    const end = String(windowForm[endField] || '');
    const timed = hourly && !!startTimeField && !!endTimeField;
    const includePartialData = windowForm[includePartialDataField] !== false;
    const [draftPartialData, setDraftPartialData] = React.useState(includePartialData);
    const [presetDraft, setPresetDraft] = React.useState(null);
    const [draftEdited, setDraftEdited] = React.useState(false);
    const menuValue = deferPreset ? (draftEdited ? 'custom' : presetDraft?.value ?? value) : value;
    const [appliedAt, setAppliedAt] = React.useState(() => new Date());
    const resolvePreset = React.useCallback((preset, instant, partial) => resolveDateRangePreset(
        preset, instant, resolvedLifetimeStart, resolvedTimeZone, null,
        {timePrecision: hourly ? 'hour' : undefined, includePartialData: partial, lifetimeEnd, minDate, monthToDateFirstBrowserDayUsesLastCompletedHour},
    ), [resolvedLifetimeStart, resolvedTimeZone, hourly, lifetimeEnd, minDate, monthToDateFirstBrowserDayUsesLastCompletedHour]);
    const applied = React.useMemo(() => hourly && value !== 'custom'
        ? resolvePreset(value, appliedAt, includePartialData) : null,
        [hourly, value, resolvePreset, appliedAt, includePartialData]);
    const readDraft = (preset = applied) => ({
        start: preset?.start ?? start,
        end: preset?.end ?? end,
        ...(timed ? {
            startTime: (preset?.startTime ?? (value === 'custom' ? windowForm[startTimeField] : undefined)) ?? '00:00',
            endTime: (preset?.endTime ?? (value === 'custom' ? windowForm[endTimeField] : undefined)) ?? '23:59',
        } : {}),
    });
    const [customDraft, setCustomDraft] = React.useState(readDraft);
    const invalidTime = draft => timed && (
        ![draft.startTime, draft.endTime].every(time => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
        || (draft.start === draft.end && draft.startTime > draft.endTime));
    // An empty field is incomplete. A date rejected by the calendar needs feedback after blur.
    const invalid = customDraft.start === null || customDraft.end === null ||
        (!!customDraft.start && !!customDraft.end && (customDraft.start > customDraft.end || invalidTime(customDraft)));
    const selected = options.find((option) => String(option.value) === String(value));
    const selectedLabel = selected?.label || item?.label || 'Select period';
    const times = timed && value === 'custom' ? readDraft() : applied;
    const startTime = hourly ? ' ' + (times?.startTime || '00:00') : '';
    const endTime = hourly ? ' ' + (times?.endTime || '23:59') : '';
    const triggerLabel = start && end
        ? `${selectedLabel}: ${formatDateRangeDay(start)}${startTime} – ${formatDateRangeDay(end)}${endTime}`
        : selectedLabel;
    const setAppliedFields = (patch) => {
        if (!context?.signals?.windowForm) return;
        const previous = context.signals.windowForm.peek?.() || context.signals.windowForm.value || {};
        context.signals.windowForm.value = {...previous, ...patch};
    };
    const setAppliedField = (field, nextValue) => setAppliedFields({[field]: nextValue});
    const appliedFields = {startField, endField, granularityField, resolvedEndTimeField};
    React.useLayoutEffect(() => {
        if (controlled) return;
        const current = context?.signals?.windowForm?.peek?.() || context?.signals?.windowForm?.value || {};
        if (String(value).toLowerCase() === 'custom') {
            if (resolvedEndTimeField && current[resolvedEndTimeField]) setAppliedField(resolvedEndTimeField, '');
            return;
        }
        const resolved = applied || resolvePreset(value, new Date(), includePartialData);
        if (!resolved) return;
        const patch = resolveDateRangePresetSyncPatch(current, resolved, appliedFields);
        if (patch) setAppliedFields(patch);
    }, [controlled, value, context, startField, endField, granularityField, resolvedEndTimeField, resolvePreset, applied]);
    const stagePreset = (nextValue, partial) => {
        const instant = new Date();
        const resolved = resolvePreset(nextValue, instant, partial);
        setPresetDraft({value: nextValue, instant, resolved});
        setDraftEdited(false);
        setCustomDraft(readDraft(resolved));
    };
    const partialDataPatch = () => deferPreset && draftPartialData !== includePartialData
        ? {[includePartialDataField]: draftPartialData} : {};
    const changePartialData = (checked) => {
        if (deferPreset) {
            setDraftPartialData(checked);
            if (String(menuValue).toLowerCase() !== 'custom') stagePreset(menuValue, checked);
            return;
        }
        if (!hourly) return setAppliedField(includePartialDataField, checked);
        const instant = new Date();
        const resolved = resolvePreset(value, instant, checked);
        if (!resolved?.canExcludeToday) return;
        setAppliedAt(instant);
        setCustomDraft(readDraft(resolved));
        batch(() => {
            setAppliedFields({[includePartialDataField]: checked, ...resolveDateRangePresetSyncPatch({}, resolved, appliedFields)});
            onChange?.(value);
        });
    };
    const rememberCommit = (result, name) => {
        const session = context?.services?.datePresetSession;
        if (typeof session?.write !== 'function' || typeof sessionPresetKey !== 'string' || !sessionPresetKey.trim()
            || typeof onChange !== 'function' || presetPending) return result;
        let pending = pendingPresetCommits.get(session);
        if (!pending) pendingPresetCommits.set(session, pending = new Map());
        const revision = Symbol();
        pending.set(sessionPresetKey, revision);
        const remember = accepted => {
            if (pending.get(sessionPresetKey) === revision) {
                pending.delete(sessionPresetKey);
                if (accepted !== false) session.write(sessionPresetKey, name);
            }
            return accepted;
        };
        return typeof result?.then === 'function' ? result.then(remember) : remember(result);
    };
    const commitPreset = (nextValue, strict, draft = null) => {
        const instant = draft?.instant ?? new Date();
        const resolved = draft ? draft.resolved : resolvePreset(nextValue, instant, includePartialData);
        if (hourly) setAppliedAt(instant);
        const result = batch(() => {
            if (resolved || draft) {
                setAppliedFields({...(draft ? partialDataPatch() : {}),
                    ...(resolved ? resolveDateRangePresetSyncPatch({}, resolved, appliedFields) : {})});
            }
            return (strict && onChange?.operate ? onChange.operate : onChange)?.(nextValue);
        });
        setOpen(false);
        if (resolved && typeof nextValue === 'string'
            && options.some(option => option.value === nextValue && option.disabled !== true)) {
            return rememberCommit(result, nextValue);
        }
        return result;
    };
    const choosePreset = (option, strict=false) => {
        if (String(option?.value).toLowerCase() === 'custom') return;
        if (deferPreset && !strict) {
            stagePreset(option.value, draftPartialData);
            return;
        }
        if (controlled) {
            // The host owns asynchronous context, generation checks and the one
            // atomic range commit. No default timezone/signal effect runs here.
            setPresetRequestError('');
            return Promise.resolve().then(() => onPresetRequest?.(option)).then(result => {
                if (result !== false) setOpen(false);
                return result;
            }).catch(error => {
                setPresetRequestError('The date preset could not resolve. Enter dates manually or retry.');
                if (strict) throw error;
                return false;
            });
        }
        return commitPreset(option?.value, strict);
    };
    const applyCustomDraft = (draft,strict=false) => {
        if (!customApplyEnabled || !draft.start || !draft.end || draft.start > draft.end || invalidTime(draft)) return false;
        const dates = timed ? {start: draft.start, end: draft.end} : draft;
        const error=validateWidgetControlValue(dates,{item:{widget:'dateRange'},props:{}});if(error)throw new Error(error);
        if (controlled) {
            const commit = () => {
                setPresetRequestError('');
                onRangeChange({start: draft.start, end: draft.end});
                setOpen(false);
            };
            // Native operations return the revision immediately after the
            // callback. Include the controlled draft in that revision.
            if (strict) flushSync(commit);
            else commit();
            return true;
        }
        const startDate = new Date(`${draft.start}T00:00:00Z`),endDate = new Date(`${draft.end}T00:00:00Z`);
        const durationDays = Math.floor((endDate.getTime()-startDate.getTime())/86400000)+1;
        const result=batch(()=>{
            setAppliedFields({...(!strict ? partialDataPatch() : {}),[startField]:draft.start,[endField]:draft.end,[granularityField]:durationDays<=2?'hour':'day',
                ...(resolvedEndTimeField ? {[resolvedEndTimeField]: ''} : {}),
                ...(timed ? {[startTimeField]: draft.startTime, [endTimeField]: draft.endTime} : {})});
            return (strict && onChange?.operate?onChange.operate:onChange)?.('custom');
        });
        setOpen(false);
        return rememberCommit(result, null);
    };
    const pendingPreset = deferPreset && presetDraft;
    const applyDates = () => {
        if (pendingPreset) return commitPreset(pendingPreset.value, false, pendingPreset);
        if (deferPreset && !draftEdited && selected && String(selected.value).toLowerCase() !== 'custom') {
            return commitPreset(selected.value, false);
        }
        return applyCustomDraft(customDraft);
    };
    const changeOpen = next => {
        if (next && !open) {
            setCustomDraft(readDraft());
            setDraftPartialData(includePartialData);
            setPresetDraft(null);
            setDraftEdited(false);
        }
        setOpen(next);
    };
    const toggleOpen = () => changeOpen(!open);
    const editDraft = (field, next) => {
        onDraftChange?.();
        if (deferPreset) {
            setPresetDraft(null);
            setDraftEdited(true);
        }
        setCustomDraft(previous => ({...previous, [field]: next}));
    };
    useRegisteredControlActions({windowId:context?.identity?.windowId,dataSourceRef:context?.identity?.dataSourceRef,controlId:item?.id,scope:item?.scope || 'form',dataField:item?.dataField,bindingPath:item?.bindingPath || item?.id,type:'dateRangePreset'},()=>({
        visible:isLiveControlVisible(triggerRef.current),disabled:disabled===true,readOnly:readOnly===true,value,options,
        constraints:{customApplyEnabled,startField,endField,granularityField},
        actions:{click:toggleOpen,focus:()=>{triggerRef.current?.focus?.();return document.activeElement===triggerRef.current;},setValue:({value:next})=>{
            if(next && typeof next==='object' && !Array.isArray(next)) {if(!customApplyEnabled)throw new Error(customDisabledMessage);return applyCustomDraft(next,true);}
            const option=options.find(option=>Object.is(option.value,next)&&option.disabled!==true&&String(option.value).toLowerCase()!=='custom');
            if(!option)throw new Error('preset is unavailable; custom requires explicit start/end');
            return choosePreset(option,true);
        }}
    }),`${disabled}:${readOnly}:${open}`);
    const renderCustomCalendar = (edge, label) => <CalendarInput
        {...buildDateProps({type:'date',dateFnsFormat:'MMM d, yyyy',valueMode:'civil'}, {properties:{
            inputProps:{'aria-label':label,leftIcon:<SharedIcon name="lucide:calendar" className="bp6-icon"/>},
            ...(edge === 'start' && customDraft.end ? {maxDate:parseCivilDateInput(customDraft.end)} : {}),
            ...(edge === 'end' && customDraft.start ? {minDate:parseCivilDateInput(customDraft.start)} : {}),
        }})}
        timezone="UTC" value={normalizeDateInputValue(customDraft[edge], 'civil') || null}
        canClearSelection={false}
        dayPickerProps={{components:calendarComponents,classNames:{day:'rdp-day bp6-popover-dismiss'}}}
        popoverProps={anchoredPopoverProps({minimal:true,captureDismiss:true,shouldReturnFocusOnClose:false})}
        onError={() => editDraft(edge, null)}
        onChange={(next,isUserChange) => {if(isUserChange) editDraft(edge, serializeDateInputValue(next,'civil'));}}/>;
    const renderTime = edge => <InputGroup type="time" aria-label={`Custom ${edge} time`}
        value={customDraft[edge + 'Time'] || ''} disabled={disabled || readOnly}
        onChange={event => editDraft(edge + 'Time', event.target.value)}/>;
    const ApplyButton = themedCalendar ? ForgeButton : Button;
    const panel = (
                <div
                    className={themedCalendar ? 'forge-date-range-preset-menu' : undefined}
                    role="dialog"
                    aria-label={`${item?.label || 'Date range'} options`}
                    style={{
                        ...(!themedCalendar ? {position:'fixed',top:popupPosition.top,left:popupPosition.left,zIndex:3000} : {}),
                        width: themedCalendar ? '100%' : 360,
                        maxWidth: 'min(360px, calc(100vw - 32px))',
                        border: themedCalendar ? 'var(--forge-border-width, 1px) solid var(--forge-border-color)' : '1px solid #d7dbe5',
                        borderRadius: themedCalendar ? 'var(--forge-menu-radius, 6px)' : 10,
                        background: themedCalendar ? 'var(--forge-surface-raised)' : '#ffffff',
                        color: themedCalendar ? 'var(--forge-text)' : undefined,
                        colorScheme: themedCalendar ? theme.mode : undefined,
                        boxShadow: themedCalendar ? 'var(--forge-menu-shadow, none)' : '0 12px 30px rgba(31, 41, 55, 0.16)',
                        padding: 12,
                    }}
                >
                    {themedCalendar ? <Menu role="listbox" aria-label="Date presets">
                        {options.filter(option => String(option.value).toLowerCase() !== 'custom').map(option => <MenuItem
                            key={option.value} text={option.label} roleStructure="listoption"
                            selected={String(option.value) === String(menuValue)} shouldDismissPopover={false}
                            disabled={option.disabled === true || controlled && typeof onPresetRequest !== 'function'}
                            onClick={() => choosePreset(option)}/>)}
                    </Menu> : <div style={{display:'grid',gridTemplateColumns:'repeat(2, minmax(0, 1fr))',gap:6}}>
                        {options.filter(option => String(option.value).toLowerCase() !== 'custom').map(option => <Button
                            key={option.value} type="button" minimal={String(option.value) !== String(menuValue)}
                            intent={String(option.value) === String(menuValue) ? 'primary' : 'none'} alignText="left"
                            disabled={option.disabled === true || controlled && typeof onPresetRequest !== 'function'}
                            onClick={() => choosePreset(option)}>{option.label}</Button>)}
                    </div>}
                    <div style={{margin: '12px -12px', borderTop: themedCalendar ? '1px solid var(--forge-border-color)' : '1px solid #e4e7ee'}} />
                    <div style={{fontSize: 12, fontWeight: 700, color: themedCalendar ? 'var(--forge-text)' : '#394257', marginBottom: 8}}>Custom</div>
                    <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8}}>
                        <label style={{display: 'grid', gap: 4, fontSize: 11, color: themedCalendar ? 'var(--forge-text-secondary)' : '#596579'}}>
                            Start
                            {themedCalendar ? renderCustomCalendar('start','Custom start date') : <input
                                className="bp6-input"
                                type="date"
                                aria-label="Custom start date"
                                value={customDraft.start}
                                max={customDraft.end || undefined}
                                onChange={event => editDraft('start', event.target.value)}
                            />}
                        </label>
                        <label style={{display: 'grid', gap: 4, fontSize: 11, color: themedCalendar ? 'var(--forge-text-secondary)' : '#596579'}}>
                            End
                            {themedCalendar ? renderCustomCalendar('end','Custom end date') : <input
                                className="bp6-input"
                                type="date"
                                aria-label="Custom end date"
                                value={customDraft.end}
                                min={customDraft.start || undefined}
                                onChange={event => editDraft('end', event.target.value)}
                            />}
                        </label>
                        {timed && renderTime('start')}
                        {timed && renderTime('end')}
                    </div>
                    {invalid && <div role="alert">{timed ? 'Enter a start date and time at or before the end.' : 'Start date must be on or before end date.'}</div>}
                    <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10}}>
                        <span style={{display: 'grid', gap: 4, color: themedCalendar ? 'var(--forge-text-secondary)' : '#6c7587', fontSize: 10, lineHeight: 1.3}}>
                            {!controlled && <Checkbox
                                className="forge-blueprint-checkbox-compat"
                                checked={deferPreset ? draftPartialData : includePartialData}
                                label="Include today's partial data"
                                disabled={hourly && !(pendingPreset ? pendingPreset.resolved : applied)?.canExcludeToday}
                                onChange={(event) => changePartialData(event.target.checked)}
                            />}
                            {customApplyEnabled ? null : customDisabledMessage}
                        </span>
                        <ApplyButton type="button" {...(themedCalendar ? {variant:'primary'} : {intent:'primary'})} disabled={!pendingPreset && (!customApplyEnabled || !customDraft.start || !customDraft.end || invalid)} onClick={applyDates}>
                            Apply dates
                        </ApplyButton>
                    </div>
                </div>
    );
    return (
        <div className="forge-date-range-preset" data-readonly={readOnly && !disabled || undefined} style={{position:'relative',minWidth:0,width:'100%'}}>
            {themedCalendar ? <Popover minimal matchTargetWidth popupKind="dialog" isOpen={open} disabled={readOnly || disabled}
                onInteraction={changeOpen}
                content={panel} targetProps={{onKeyDown:undefined}}>
                <Button ref={triggerRef} type="button" className="forge-button forge-dropdown-trigger"
                    rightIcon={<SharedIcon name="lucide:chevron-down" className="bp6-icon"/>}
                    aria-haspopup="dialog" aria-expanded={open} disabled={readOnly || disabled} title={triggerLabel}
                    style={{width:'100%',justifyContent:'space-between'}}>{triggerLabel}</Button>
            </Popover> : <>
                <Button ref={triggerRef} type="button" rightIcon={typeof (open ? 'chevron-up' : 'chevron-down') === "string" && (open ? 'chevron-up' : 'chevron-down') ? <SharedIcon name={open ? 'chevron-up' : 'chevron-down'} className="bp6-icon"/> : (open ? 'chevron-up' : 'chevron-down')} aria-haspopup="dialog" aria-expanded={open} disabled={readOnly || disabled} title={triggerLabel} onClick={toggleOpen} style={{width:'100%',justifyContent:'space-between'}}>{triggerLabel}</Button>
                {open && typeof document !== 'undefined' ? createPortal(panel,theme?.portalContainer || document.body) : null}
            </>}
            {controlled && presetPending && <span role="status">Resolving date preset…</span>}
            {presetRequestError && <span role="alert">{presetRequestError}</span>}
        </div>
    );
}

/* ------------------------------ Pack ---------------------------------- */

export function registerPack() {
    // Widget key mirrors legacy "text" type – decide variant at runtime
    registerWidget('text', (props) => {
        if (props?.item?.lookup) {
            return <TextLookup {...props} />;
        }
        return <TextInput {...props} />;
    }, { framework: 'blueprint' });

    /* -------------------- Password input --------------------------- */
    registerWidget('password', (props) => <TextInput {...props} type="password" />, { framework: 'blueprint' });

    registerEventAdapter('password', {
        onChange: ({ adapter }) => (e) => {
            const val = e?.target?.value ?? e;
            adapter.set(val);
        },
    });

    /* -------------------- Local file selector -------------------- */
    const explicitFileClear = Symbol('explicitFileClear');
    registerWidget('file', ({onChange, readOnly, disabled, value, item, style, context, adapter, options, ...rest}) => {
        const fileInputRef = React.useRef(null);
        const [readError, setReadError] = React.useState(false);
        const multiple = item?.multiple === true || item?.properties?.multiple === true;
        const selectedName = Array.isArray(value) ? value.map(file => file?.filename || file?.name).filter(Boolean).join(', ') : value && typeof value === 'object' ? value.name : String(value || '');
        React.useLayoutEffect(() => {
            const input = fileInputRef.current;
            return () => {
                if (input) {
                    finishFileRead(input.forgeFileSelection);
                    input.forgeFileSelection = undefined;
                }
            };
        }, [context?.signals?.form, item?.dataField, item?.bindingPath, item?.id]);
        React.useEffect(() => {
            if (!selectedName && fileInputRef.current) {
                fileInputRef.current.value = '';
                finishFileRead(fileInputRef.current.forgeFileSelection);
                fileInputRef.current.forgeFileSelection = undefined;
            }
        }, [selectedName]);
        const selectFile = async event => {
            const input = event.target;
            if (!input?.files?.length) return;
            setReadError(false);
            let read;
            try {
                const completion = onChange?.(event);
                read = input.forgeFileSelection;
                await completion;
            } catch {
                if (fileInputRef.current === input && input.forgeFileSelection === read) setReadError(true);
            }
        };
        const clearFile = () => {
            const input = fileInputRef.current;
            if (input) {
                input.value = '';
                finishFileRead(input.forgeFileSelection);
                input.forgeFileSelection = undefined;
            }
            setReadError(false);
            beginFileSelection(context, item, false);
            adapter?.set?.(multiple ? [] : null);
            // Notify the same authored event so dependent validation refreshes.
            if (input) {
                input.forgeFileSelection = explicitFileClear;
                try { onChange?.({target: input}); }
                finally {
                    if (input.forgeFileSelection === explicitFileClear) input.forgeFileSelection = undefined;
                }
            }
        };
        return (
            <FilePicker
                selectedName={selectedName}
                multiple={multiple}
                style={style}
                disabled={disabled || readOnly}
                inputProps={{
                    ...rest,
                    accept: rest.accept || item?.accept || item?.properties?.accept || '.csv',
                    ref: fileInputRef,
                }}
                onInputChange={selectFile}
                onClear={clearFile}
            >
                {readError && <span data-forge-part="validation-message" role="alert">Could not read the selected file. Choose it again.</span>}
            </FilePicker>
        );
    }, {framework: 'blueprint'});

    registerEventAdapter('file', {
        onChange: ({adapter, context, item}) => async (event) => {
            const input = event?.target;
            if (input?.forgeFileSelection === explicitFileClear) return true;
            const files = Array.from(input?.files || []);
            if (!files.length) return false;
            finishFileRead(input.forgeFileSelection);
            const read = beginFileSelection(context, item);
            input.forgeFileSelection = read;
            try {
                const encoded = input.multiple ? await Promise.all(files.map(fileToMCPBlob)) : await fileToMCPBlob(files[0]);
                if (input.forgeFileSelection !== read || !currentFileRead(read)) return false;
                adapter.set(encoded);
                return true;
            } catch (error) {
                if (input.forgeFileSelection !== read || !currentFileRead(read)) return false;
                throw error;
            } finally {
                finishFileRead(read);
            }
        },
    });

    /* -------------------- Object / JSON viewer -------------------- */
    registerWidget(
        'object',
        ({ readOnly, onChange, ...rest }) => (
            <PrettyJson readOnly={readOnly} onChange={onChange} {...rest} />
        ),
        { framework: 'blueprint' }
    );

    registerEventAdapter('object', {
        onChange: ({ adapter }) => (v) => adapter.set(v),
    });

    // Basic onChange → adapter.set mapping
    registerEventAdapter('text', {
        onBlur: () => () => {},
        onChange: ({ adapter }) => (e) => {
            const val = e?.target?.value ?? e;
            adapter.set(val);
        },
    });

    /* -------------------- Numeric / Number -------------------------- */

    /* -------------------- Number / Numeric input ------------------- */
    registerWidget(
        'number',
        ({ value = '', onValueChange, readOnly, nullable = false, min, stepSize, minorStepSize, fill, buttonPosition, className, ...rest }) => {
            const empty = nullable && (value === '' || value === null || value === undefined);
            const resolvedMinorStepSize = resolveNumericInputMinorStepSize(stepSize, minorStepSize);
            const fieldTrackControl = isFieldTrackControl(rest['data-forge-field-track-control']);
            // Only explicit fractional controls need to preserve a trailing decimal while typing.
            const decimal = minorStepSize > 0 && minorStepSize < 1;
            const NumberInput = decimal ? DecimalAmountInput : NumericInput;
            return (
                <NumberInput
                    {...rest}
                    className={mergeClassNames(
                        'forge-number-input',
                        fieldTrackControl && 'forge-field-track-number',
                        className,
                    )}
                    fill={resolveFieldTrackFill(fieldTrackControl, fill)}
                    buttonPosition={fieldTrackControl && buttonPosition === undefined ? 'none' : buttonPosition}
                    {...(decimal && {nullable})}
                    value={decimal ? value : empty ? '' : (value ?? '')}
                    min={nullable ? undefined : min}
                    onValueChange={decimal ? onValueChange : (valueAsNumber, valueAsString) => {
                        onValueChange?.(numericInputValue(valueAsNumber, valueAsString, nullable));
                    }}
                    readOnly={readOnly}
                    stepSize={stepSize}
                    minorStepSize={resolvedMinorStepSize}
                />
            );
        },
        { framework: 'blueprint' }
    );

    registerEventAdapter('number', {
        onValueChange: ({ adapter }) => (v) => adapter.set(v),
    });

    /* -------------------- TextArea ---------------------------------- */
    registerWidget(
        'textarea',
        ({ value = '', onChange, readOnly, style, className, ...rest }) => (
            <TextArea
                {...rest}
                fill
                value={value}
                onChange={(e) => onChange?.(e.target.value)}
                readOnly={readOnly}
                className={['forge-textarea', className].filter(Boolean).join(' ')}
                style={style}
            />
        ),
        { framework: 'blueprint' }
    );

    registerEventAdapter('textarea', {
        onBlur: () => () => {},
        onChange: ({ adapter }) => (e) => {
            const val = e?.target?.value ?? e;
            adapter.set(val);
        },
    });

    /* -------------------- JSON-Schema viewer ----------------------- */
    // Usage: set `widget: schema` for a form field whose value is a JSON-Schema
    // object.  The control renders SchemaExplorer in read-only mode.
    registerWidget(
        'schema',
        ({ value }) => (
            <div style={{ maxHeight: 300, overflow: 'auto' }}>
                <SchemaExplorer value={value} />
            </div>
        ),
        { framework: 'blueprint' }
    );

    /* -------------------- Checkbox / Toggle ------------------------- */
    registerWidget(
        'checkbox',
        ({ value = false, onChange, readOnly, disabled, className, ...rest }) => (
            <Checkbox
                {...rest}
                className={[className, 'forge-blueprint-checkbox-compat'].filter(Boolean).join(' ')}
                checked={!!value}
                onChange={(e) => onChange?.(e.target.checked)}
                disabled={disabled || readOnly}
            />
        ),
        { framework: 'blueprint' }
    );

    registerWidget('toggle', ({ value = false, onChange, readOnly, disabled, type: _type, widget: _widget, ...rest }) => (
        <Switch
            {...rest}
            checked={!!value}
            onChange={(e) => onChange?.(e.target.checked)}
            disabled={disabled || readOnly}
        />
    ), { framework: 'blueprint' });

    // Explicit switch uses a small native button shell so it remains visually
    // stable even when host and embedded Blueprint CSS versions differ.
    registerWidget('switch', SwitchControl, { framework: 'blueprint' });
    registerWidget('booleanPill', (props) => <BooleanPill {...props}/>, { framework: 'blueprint' });
    registerWidget('chipList', (props) => <ChipList {...props}/>, { framework: 'blueprint' });
    registerWidget('contentCarousel', props => <ContentCarousel {...props}/>, {framework: 'blueprint'});
    registerWidget('cardRail', props => <CardRail {...props}/>, {framework: 'blueprint'});
    registerWidget('cardRailGroup', props => <CardRailGroup {...props}/>, {framework: 'blueprint'});
    registerWidget('filterChips', props => <FilterChips {...props} options={permittedOptions(props.options, props.context)}/>, {framework: 'blueprint'});
    for (const key of ['contentCarousel', 'cardRail', 'cardRailGroup']) registerEventAdapter(key, {
        onClick: () => () => {}, onTagClick: () => () => {}, onCountClick: () => () => {}
    });
    registerEventAdapter('filterChips', {onChange: ({adapter}) => values => adapter.set(values)});

    const checkboxChangeHandler = ({ adapter }) => (arg) => {
        if (arg && arg.target) {
            adapter.set(arg.target.checked);
        } else {
            adapter.set(!!arg);
        }
    };

    registerEventAdapter('checkbox', {
        onChange: checkboxChangeHandler,
    });
    registerEventAdapter('toggle', {
        onChange: checkboxChangeHandler,
    });
    registerEventAdapter('switch', {
        onChange: checkboxChangeHandler,
    });
    registerEventAdapter('booleanPill', {
        onChange: ({ adapter }) => (value) => adapter.set(!!value),
    });
    registerEventAdapter('chipList', {
        onChange: ({ adapter }) => (values) => adapter.set(Array.isArray(values) ? values : []),
    });

    /* -------------------- Select / Dropdown ------------------------- */
    registerWidget(
        'select',
        function BPSelect({
            value,
            onChange,
            onOptionsRequest,
            optionsFetchStatus,
            onFocus,
            onClick,
            onKeyDown,
            readOnly,
            disabled,
            options = [],
            context,
            fill,
            filterable,
            alignText,
            itemListPredicate,
            itemPredicate,
            itemRenderer,
            noResults,
            inputProps,
            menuProps,
            popoverContentProps,
            popoverProps,
            popoverTargetProps,
            placeholder,
            id,
            'aria-label': ariaLabel,
            'aria-labelledby': ariaLabelledBy,
            'aria-describedby': ariaDescribedBy,
            'aria-required': ariaRequired,
            'aria-invalid': ariaInvalid,
            'data-forge-widget': forgeWidget,
            'data-forge-control-id': forgeControlId,
            'data-forge-part': forgePart,
            'data-forge-field-track-control': fieldTrackControl,
            ...rest
        }) {
            const themed = usesSharedDesignSystem(useForgeTheme());
            const triggerRef = React.useRef(null);
            const visibleOptions = permittedOptions(options, context);
            const selected = visibleOptions.find((o) => String(o.value) === String(value));
            const isFieldTrack = isFieldTrackControl(fieldTrackControl);
            const sharedDropdown = themed && !isFieldTrack;
            const resolvedFill = resolveFieldTrackFill(isFieldTrack, fill);
            const resolvedFilterable = filterable === undefined
                ? (isFieldTrack && visibleOptions.length >= 10)
                : filterable;
            const unavailable = readOnly || disabled;
            const selectRest = isFieldTrack ? rest : {
                ...rest,
                ...(ariaLabelledBy !== undefined ? {'aria-labelledby': ariaLabelledBy} : {}),
                ...(ariaDescribedBy !== undefined ? {'aria-describedby': ariaDescribedBy} : {}),
                ...(ariaRequired !== undefined ? {'aria-required': ariaRequired} : {}),
                ...(ariaInvalid !== undefined ? {'aria-invalid': ariaInvalid} : {}),
                ...(forgeWidget !== undefined ? {'data-forge-widget': forgeWidget} : {}),
                ...(forgeControlId !== undefined ? {'data-forge-control-id': forgeControlId} : {}),
                ...(forgePart !== undefined ? {'data-forge-part': forgePart} : {}),
            };
            const defaultPopoverProps = {minimal: true, matchTargetWidth: true, placement: 'bottom-start'};
            const requestOptions = reason => {
                if (!unavailable) onOptionsRequest?.(reason);
            };
            const opening = (...args) => {
                if (isFieldTrack) inheritFieldTrackSelectTokens(args[0], triggerRef.current);
                requestOptions('open');
                popoverProps?.onOpening?.(...args);
            };
            const resolvedPopoverProps = isFieldTrack ? {
                ...defaultPopoverProps,
                ...popoverProps,
                popoverClassName: mergeClassNames(
                    'forge-field-track-select-popover',
                    popoverProps?.popoverClassName,
                ),
                portalClassName: mergeClassNames(
                    'forge-field-track-select-portal',
                    popoverProps?.portalClassName,
                ),
            } : (sharedDropdown ? {
                ...defaultPopoverProps,
                ...popoverProps,
                popoverClassName: mergeClassNames(
                    resolvedFilterable && 'forge-searchable-dropdown',
                    popoverProps?.popoverClassName,
                ),
            } : (popoverProps === undefined ? defaultPopoverProps : popoverProps));
            const lazyPopoverProps = isFieldTrack || onOptionsRequest ? {...resolvedPopoverProps, onOpening: opening} : resolvedPopoverProps;
            // Select restores its trigger on closing. A second overlay restore after
            // the transition would steal focus from a newly focused field.
            const focusSafePopoverProps = {shouldReturnFocusOnClose: false, ...lazyPopoverProps, onClosing: node => {
                preserveSelectExternalFocus(node, triggerRef.current);
                lazyPopoverProps?.onClosing?.(node);
            }};
            const resolvedPopoverTargetProps = isFieldTrack ? {
                ...popoverTargetProps,
                className: mergeClassNames(
                    'forge-field-track-select-target',
                    popoverTargetProps?.className,
                ),
            } : popoverTargetProps;
            const resolvedMenuProps = isFieldTrack ? {
                ...menuProps,
                className: mergeClassNames(
                    'forge-field-track-select-menu',
                    menuProps?.className,
                ),
            } : menuProps;
            const resolvedInputProps = resolvedFilterable ? {
                type: 'search',
                role: 'searchbox',
                ...(themed && !isFieldTrack ? {leftIcon:<SharedIcon name="lucide:search" className="bp6-icon"/>} : {}),
                ...inputProps,
                className: mergeClassNames(
                    isFieldTrack && 'forge-field-track-select-search',
                    inputProps?.className,
                ),
                'aria-label': inputProps?.['aria-label'] || `Search ${ariaLabel || rest.item?.label || 'options'}`,
            } : inputProps;
            const resolvedItemPredicate = resolvedFilterable
                && itemPredicate === undefined
                && itemListPredicate === undefined
                ? defaultSelectItemPredicate
                : itemPredicate;
            const defaultItemRenderer = (item, {handleClick,handleFocus,id:itemId,modifiers,ref}) => (
                <MenuItem key={item.value} ref={isFieldTrack || themed ? ref : undefined} id={isFieldTrack || themed ? itemId : undefined}
                    className={isFieldTrack ? 'forge-field-track-select-option' : undefined}
                    text={item.label} htmlTitle={item.tooltip || undefined} active={modifiers.active}
                    disabled={isSelectOptionDisabled(item)} roleStructure={isFieldTrack || themed ? 'listoption' : undefined}
                    selected={isFieldTrack || themed ? String(item.value) === String(value) : undefined} onFocus={isFieldTrack || themed ? handleFocus : undefined}
                    onClick={isSelectOptionDisabled(item) ? undefined : handleClick}/>
            );
            const resolvedNoResults = resolvedFilterable && noResults === undefined ? (
                <MenuItem
                    className={isFieldTrack ? "forge-field-track-select-option forge-field-track-select-empty" : undefined}
                    disabled
                    roleStructure={isFieldTrack || themed ? "listoption" : undefined}
                    text="No matching options"
                />
            ) : noResults;
            return (
                <Select
                    itemsEqual="value" initialActiveItem={selected}
                    {...selectRest}
                    optionsFetchStatus={optionsFetchStatus}
                    items={visibleOptions}
                    fill={resolvedFill}
                    itemRenderer={isFieldTrack ? defaultItemRenderer : (itemRenderer || defaultItemRenderer)}
                    filterable={resolvedFilterable}
                    itemListPredicate={itemListPredicate}
                    itemPredicate={resolvedItemPredicate}
                    noResults={optionsFetchStatus === 'error'
                        ? <MenuItem disabled text="Options could not be loaded. Open again to retry."/>
                        : resolvedNoResults}
                    disabled={unavailable}
                    inputProps={resolvedInputProps}
                    menuProps={resolvedMenuProps}
                    popoverContentProps={popoverContentProps}
                    popoverProps={sharedDropdown ? dropdownMenuPopoverProps(focusSafePopoverProps) : anchoredPopoverProps(focusSafePopoverProps)}
                    popoverTargetProps={resolvedPopoverTargetProps}
                    placeholder={placeholder}
                    onItemSelect={(item) => commitSelectOption(item, onChange)}
                >
                    <Button
                        ref={triggerRef}
                        className={sharedDropdown ? "forge-dropdown-trigger" : undefined}
                        id={id}
                        aria-label={ariaLabel}
                        aria-labelledby={ariaLabelledBy}
                        aria-describedby={ariaDescribedBy}
                        aria-required={ariaRequired}
                        aria-invalid={ariaInvalid}
                        data-forge-widget={forgeWidget}
                        data-forge-control-id={forgeControlId}
                        data-forge-part={forgePart}
                        data-forge-type={rest['data-forge-type']}
                        data-forge-field-track-control={fieldTrackControl}
                        fill={resolvedFill}
                        alignText={alignText ?? 'start'}
                        ellipsizeText
                        text={selected?.label || (onOptionsRequest && value !== '' && value != null ? String(value) : placeholder || 'Select…')}
                        onFocus={event => { requestOptions('focus'); onFocus?.(event); }}
                        onClick={event => { requestOptions('open'); onClick?.(event); }}
                        onKeyDown={event => {
                            if (['Enter', ' ', 'ArrowDown'].includes(event.key)) requestOptions('open');
                            onKeyDown?.(event);
                        }}
                        rightIcon={isFieldTrack || themed ? <SharedIcon name="lucide:chevron-down"/> : "caret-down"}
                        disabled={unavailable}
                    />
                </Select>
            );
        },
        { framework: 'blueprint' },
    );

    registerEventAdapter('select', {
        onChange: ({ adapter }) => (val) => adapter.set(val?.value ?? val),
        onItemSelect: ({ adapter }) => (val) => adapter.set(val?.value ?? val),
    });

    /* -------------------- Multi-select ------------------------------ */
    registerWidget(
        'multiSelect',
        function BPMultiSelect({
            value = [],
            onChange,
            onItemSelect,
            onOptionsRequest,
            optionsFetchStatus,
            onFocus,
            onClick,
            onKeyDown,
            id,
            'aria-label': ariaLabel,
            'aria-labelledby': ariaLabelledBy,
            readOnly,
            disabled,
            options = [],
            appearance,
            placeholder,
            style,
            context,
            ...rest
        }) {
            const themed = usesSharedDesignSystem(useForgeTheme());
            const unavailable = !!(readOnly || disabled);
            const requestOptions = reason => { if (!unavailable) onOptionsRequest?.(reason); };
            const lazyGroup = onOptionsRequest ? {id, role: 'group', 'aria-label': ariaLabel,
                'aria-labelledby': ariaLabelledBy, tabIndex: unavailable ? -1 : 0,
                onFocusCapture: () => requestOptions('focus'), onClick: () => requestOptions('open')} : {id};
            const selectedValues = normalizeMultiValues(value);
            const selectedSet = new Set(selectedValues);
            const normalizedOptions = permittedOptions(options, context);
            const ordered = appearance === 'orderedTags';
            const byValue = ordered ? new Map(normalizedOptions.map(o => [String(o?.value ?? ''), o])) : null;
            const selectedItems = ordered
                ? selectedValues.map(value => byValue.get(value) || {value, label: value})
                : onOptionsRequest
                ? selectedValues.map(selected => normalizedOptions.find(opt => String(opt?.value ?? '') === selected)
                    || {value: selected, label: selected})
                : normalizedOptions.filter((opt) => selectedSet.has(`${opt?.value ?? ''}`));
            const availableOptions = themed || ordered ? normalizedOptions.filter(opt => !selectedSet.has(`${opt?.value ?? ''}`)) : normalizedOptions;
            const optionDisabled = option => isSelectOptionDisabled(option) && !selectedSet.has(String(option.value ?? ''));
            const itemDisabled = (item, index) => optionDisabled(item)
                || (typeof rest.itemDisabled === 'function' ? rest.itemDisabled(item, index) : Boolean(item?.[rest.itemDisabled]));
            const toggle = (option) => {
                const optionValue = `${option?.value ?? ''}`;
                if (unavailable || !optionValue || optionDisabled(option)) return;
                const next = selectedSet.has(optionValue)
                    ? selectedValues.filter((v) => v !== optionValue)
                    : [...selectedValues, optionValue];
                onItemSelect?.(option);
                onChange?.(next);
            };

            if (String(appearance || '').toLowerCase() === 'checkboxes') {
                const checkboxContainerStyle = {
                    display: 'flex',
                    flexWrap: 'wrap',
                    columnGap: 18,
                    rowGap: 10,
                    alignItems: 'start',
                    ...(style || {}),
                };
                return (
                    <div {...lazyGroup} style={checkboxContainerStyle} className="forge-checkboxes-container">
                        {normalizedOptions.map((opt) => {
                            const optionValue = `${opt?.value ?? ''}`;
                            const optionLabel = opt?.label || optionValue;
                            return (
                                <label
                                    key={optionValue}
                                    style={{display: 'flex', alignItems: 'center', gap: 8, minWidth: 128, cursor: unavailable ? 'default' : 'pointer'}}
                                >
                                    <input
                                        type="checkbox"
                                        aria-label={optionLabel}
                                        checked={selectedSet.has(optionValue)}
                                        disabled={unavailable || optionDisabled(opt)}
                                        style={{width: 16, height: 16, margin: 0, accentColor: '#2563eb'}}
                                        onChange={() => toggle(opt)}
                                    />
                                    <span>{optionLabel}</span>
                                </label>
                            );
                        })}
                    </div>
                );
            }

            if (String(appearance || '').toLowerCase() === 'pills') {
                const chipOptions = normalizedOptions.map(option => ({
                    ...option,
                    value: String(option?.value ?? ''),
                    label: option?.label || String(option?.value ?? ''),
                    disabled: !String(option?.value ?? '') || optionDisabled(option),
                }));
                return <div {...lazyGroup} style={style} className="forge-pills-container">
                    <FilterChips aria-label={ariaLabel} value={selectedValues} options={chipOptions} disabled={unavailable}
                        onChange={next => {
                            const changed = normalizedOptions.find(option => {
                                const key = String(option?.value ?? '');
                                return selectedSet.has(key) !== next.includes(key);
                            });
                            if (changed) toggle(changed);
                        }}/>
                </div>;
            }

            const remove = (tag) => {
                if (unavailable) return;
                const tagValue = String(tag?.value ?? tag ?? '');
                onChange?.(selectedValues.filter(value => value !== tagValue));
            };

            const picker = (
                <MultiSelect
                    initialActiveItem={availableOptions.find((option,index)=>!itemDisabled(option,index))}
                    {...rest}
                    optionsFetchStatus={optionsFetchStatus}
                    items={availableOptions}
                    itemDisabled={itemDisabled}
                    selectedItems={selectedItems}
                    itemsEqual={rest.itemsEqual === undefined ? (themed?'value':undefined) : rest.itemsEqual}
                    disabled={unavailable}
                    fill
                    resetOnSelect={themed ? (rest.resetOnSelect === undefined ? false : rest.resetOnSelect) : true}
                    itemPredicate={(themed || ordered) && rest.itemPredicate === undefined && rest.itemListPredicate === undefined ? defaultSelectItemPredicate : rest.itemPredicate}
                    customTarget={ordered ? () => <div className="forge-multi-select-trigger" {...typographyProps('body')}>
                        <span className="forge-multi-select-placeholder">{placeholder || 'Select…'}</span>
                        <SharedIcon name="lucide:chevron-down"/>
                    </div> : themed && rest.customTarget === undefined ? selected => <div className={`forge-multi-select-trigger forge-token-summary${unavailable?' bp6-disabled':''}`} {...typographyProps('body')} title={selected.map(item=>item.label || item.value).join(', ')}>
                        {selected.length ? <OverflowList tagName="span" items={selected.slice(0,3)} collapseFrom="end" alwaysRenderOverflow
                            visibleItemRenderer={item=><Tag key={item.value}>{item.label || item.value}</Tag>}
                            overflowRenderer={hidden=>selected.length>3||hidden.length ? <Tag className="forge-multi-select-overflow">+{Math.max(0,selected.length-3)+hidden.length}</Tag> : null}/>
                            : <span className="forge-multi-select-placeholder">{placeholder || 'Select…'}</span>}
                        <SharedIcon name="lucide:chevron-down"/>
                    </div> : rest.customTarget}
                    popoverTargetProps={themed || ordered ? {id,tabIndex:unavailable?-1:0,'aria-label':ariaLabel,'aria-labelledby':ariaLabelledBy,
                        'aria-describedby':rest['aria-describedby'],'aria-required':rest['aria-required'],'aria-invalid':rest['aria-invalid'],...rest.popoverTargetProps} : rest.popoverTargetProps}
                    noResults={optionsFetchStatus === 'error'
                        ? <MenuItem disabled text="Options could not be loaded. Open again to retry."/>
                        : !themed || rest.noResults !== undefined ? rest.noResults : <MenuItem disabled roleStructure="listoption" text={availableOptions.length?'No matching options':'All options selected'}/>}
                    itemRenderer={(item, { handleClick, handleFocus, id:itemId, modifiers, ref }) => (
                        <MenuItem
                            key={`${item?.value ?? ''}`} ref={ref} id={itemId} onFocus={handleFocus}
                            text={item?.label || item?.value}
                            active={modifiers.active}
                            disabled={modifiers.disabled}
                            htmlTitle={item.tooltip || undefined}
                            roleStructure="listoption" selected={selectedSet.has(`${item?.value ?? ''}`)}
                            onClick={handleClick}
                            shouldDismissPopover={false}
                        />
                    )}
                    tagRenderer={(item) => item?.label || `${item?.value ?? ''}`}
                    tagInputProps={{
                        disabled: unavailable,
                        style: style || undefined,
                        inputProps: {
                            id:(themed||ordered)&&id?`${id}-query`:id, 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy,
                            'aria-describedby': rest['aria-describedby'],
                            'aria-errormessage': rest['aria-errormessage'],
                            'aria-required': rest['aria-required'],
                            'aria-invalid': rest['aria-invalid'],
                            onFocus: event => { requestOptions('focus'); onFocus?.(event); },
                            onClick: event => { requestOptions('open'); onClick?.(event); },
                            onKeyDown: event => {
                                if (['Enter', ' ', 'ArrowDown'].includes(event.key)) requestOptions('open');
                                onKeyDown?.(event);
                            },
                            placeholder: themed || ordered ? 'Search options…' : selectedItems.length ? '' : (placeholder || 'Select...'),
                        },
                    }}
                    onItemSelect={toggle}
                    onRemove={remove}
                    popoverProps={anchoredPopoverProps({
                        minimal: true, matchTargetWidth: true, placement: 'bottom-start',
                        // Blueprint still returns focus on Escape. An outside click
                        // must leave the next field focused after the close animation.
                        shouldReturnFocusOnClose: false,
                        popoverClassName: themed ? 'forge-multi-select-popover' : undefined,
                        onOpening: () => requestOptions('open'),
                    })}
                />
            );
            if (!ordered) return picker;
            return <div className="forge-ordered-tags" style={style}>
                {selectedItems.length > 0 && <ChipList value={selectedItems} maxVisible={selectedItems.length}
                    readOnly={unavailable} reorderable onChange={next => {
                        if (!unavailable) onChange?.(next.map(item => String(item.value)));
                    }}/>}
                {!unavailable && picker}
                {unavailable && !selectedItems.length && <span className="forge-chip-list__empty">{placeholder || 'None'}</span>}
            </div>;
        },
        { framework: 'blueprint' },
    );

    registerEventAdapter('multiSelect', {
        onChange: ({ adapter }) => (vals) => adapter.set(normalizeMultiValues(vals)),
        onItemSelect: ({ adapter }) => (selected) => {
            const optionValue = `${selected?.value ?? selected ?? ''}`;
            if (!optionValue) return;
            const current = normalizeMultiValues(adapter.get());
            const hasValue = current.includes(optionValue);
            adapter.set(hasValue ? current.filter((v) => v !== optionValue) : [...current, optionValue]);
        },
    });

    /* -------------------- Read-only Link ---------------------------- */
    registerWidget(
        'link',
        ({ value = '', readOnly, context, link, text, appearance, className, style, title, ...rest }) => {
            const themed = usesSharedDesignSystem(useForgeTheme());
            const resolved = resolveLinkTarget({
                linkConfig: link,
                value,
                context,
            });
            const isInline = String(appearance || '').trim().toLowerCase() === 'inline';
            const inlineStyle = {
                color: themed ? 'var(--forge-interaction-color)' : '#2f6de1',
                cursor: readOnly ? 'default' : 'pointer',
                fontWeight: themed ? 'var(--forge-type-body-weight, 400)' : 500,
                textDecoration: 'none',
                ...(style || {}),
            };
            if (resolved?.kind === 'window') {
                const buttonText = resolved.text || text || resolved.windowTitle || resolved.windowKey;
                const baseWindowButtonStyle = {
                    ...inlineStyle,
                    background: 'rgba(47, 109, 225, 0.08)',
                    border: '1px solid rgba(47, 109, 225, 0.18)',
                    borderRadius: 999,
                    padding: '2px 10px',
                    lineHeight: 1.5,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                };
                const windowButtonStyle = isInline
                    ? baseWindowButtonStyle
                    : {
                        ...baseWindowButtonStyle,
                        background: '#f5f8fd',
                        border: '1px solid #d0daea',
                        color: '#2d5a9e',
                        minHeight: 30,
                        fontSize: 12,
                    };
                return (
                    <button
                        type="button"
                        className={className}
                        style={{ ...windowButtonStyle, ...(themed ? {background:'transparent',borderColor:'transparent',borderRadius:'var(--forge-control-radius, 8px)',color:'var(--forge-interaction-color)',fontFamily:'inherit',fontSize:'inherit'} : {}), ...(style || {}) }}
                        title={title || resolved.title || buttonText}
                        onClick={(event) => {
                            event.preventDefault();
                            context?.handlers?.window?.openTarget?.({ target: resolved, context });
                        }}
                        {...rest}
                    >
                        {buttonText}
                    </button>
                );
            }
            const href = resolved?.href || value;
            if (!href) return null;
            if (isInline) {
                return (
                    <a
                        href={href}
                        target={resolved?.target || "_blank"}
                        rel={resolved?.rel || "noopener noreferrer"}
                        className={className}
                        style={inlineStyle}
                        title={title || resolved?.title || resolved?.text || text || href}
                    >
                        {resolved?.text || text || href}
                    </a>
                );
            }
            return (
                <AnchorButton
                    href={href}
                    target={resolved?.target || "_blank"}
                    rel={resolved?.rel || "noopener noreferrer"}
                    text={resolved?.text || text || href}
                    minimal
                    className={className}
                    style={themed ? {color:'var(--forge-interaction-color)',fontWeight:'var(--forge-type-body-weight, 400)',...style} : style}
                    title={title || resolved?.title || resolved?.text || text || href}
                    {...rest}
                />
            );
        },
        { framework: 'blueprint' }
    );

    // Link is read-only – no event adapter needed

    /* -------------------- Currency ---------------------------------- */
    registerWidget(
        'currency',
        ({ value = '', onValueChange, readOnly, currency = 'USD', nullable = false, min, stepSize, minorStepSize, majorStepSize,
            fill, buttonPosition, className, appearance, currencyOptions, onCurrencyChange, context, ...rest }) => {
            const empty = nullable && (value === '' || value === null || value === undefined);
            const resolvedMinorStepSize = resolveNumericInputMinorStepSize(stepSize, minorStepSize);
            const fieldTrackControl = isFieldTrackControl(rest['data-forge-field-track-control']);
            const money = appearance === 'money';
            const AmountInput = money ? DecimalAmountInput : NumericInput;
            const code = String(currency).toUpperCase();
            const prefix = currencyInputIcon(currency);
            const options = money && typeof onCurrencyChange === 'function'
                ? permittedOptions(currencyOptions, context).filter(item => item?.code) : [];
            const amountType = money ? typographyProps(rest['data-forge-type'] || 'body') : {};
            const affix = options.length
                ? <InlineInputSelector items={options} code={code} label="Currency" placement="bottom-end" typeRole={amountType['data-forge-type']}
                    disabled={rest.disabled || readOnly} onSelect={item => onCurrencyChange(item.code)}/>
                : <span {...amountType} aria-hidden="true" className="forge-inline-input-fixed-code">{code}</span>;
            return (
                <AmountInput
                    {...rest}
                    className={mergeClassNames(className,
                        !money && 'forge-number-input',
                        fieldTrackControl && 'forge-field-track-number',
                        money && 'forge-adorned-input',
                    )}
                    fill={resolveFieldTrackFill(fieldTrackControl, fill)}
                    buttonPosition={buttonPosition === undefined && (fieldTrackControl || money) ? 'none' : buttonPosition}
                    {...(money ? {...amountType, 'data-forge-part': 'input', rightElement: affix, nullable} : {})}
                    value={money ? value : empty ? '' : (value ?? '')}
                    min={nullable ? undefined : min}
                    onValueChange={money ? onValueChange : (valueAsNumber, valueAsString) => {
                        onValueChange?.(numericInputValue(valueAsNumber, valueAsString, nullable));
                    }}
                    readOnly={readOnly}
                    leftIcon={money && prefix ? <SharedIcon name={prefix} className="bp6-icon"/> : prefix}
                    title={rest.title || code}
                    aria-label={`${rest['aria-label'] || 'Amount'} (${code})`}
                    stepSize={stepSize}
                    minorStepSize={resolvedMinorStepSize}
                    majorStepSize={majorStepSize}
                />
            );
        },
        { framework: 'blueprint' }
    );

    registerEventAdapter('currency', {
        onValueChange: ({ adapter }) => (v) => adapter.set(v),
    });

    registerWidget('arrayFields', props => <ArrayFields {...props}/>, {framework: 'blueprint'});
    registerEventAdapter('arrayFields', {onChange: ({adapter}) => value => adapter.set(value)});

    registerWidget('mediaPreviewPopover', (props) => <MediaPreviewPopover {...props} />, {framework: 'blueprint'});
    registerWidget('mediaPreview', (props) => <MediaPreview {...props} />, {framework: 'blueprint'});

    /* -------------------- Fractional percent input ----------------- */
    registerWidget(
        'percentFraction2Input',
        ({ value, onValueChange, readOnly, className, ...rest }) => {
            return (
                <DecimalAmountInput
                    {...rest}
                    className={mergeClassNames(className, 'forge-adorned-input')}
                    data-forge-part="input"
                    value={value === '' ? null : value ?? null}
                    formatAmount={formatPercentFraction2Input}
                    parseAmount={parsePercentFraction2Input}
                    onValueChange={onValueChange}
                    readOnly={readOnly}
                    min={0}
                    max={100}
                    stepSize={0.01}
                    minorStepSize={0.01}
                    rightElement={<span className="forge-percent-suffix forge-inline-input-fixed-code" aria-hidden="true">%</span>}
                />
            );
        },
        { framework: 'blueprint' }
    );

    registerEventAdapter('percentFraction2Input', {
        onValueChange: ({ adapter }) => (v) => adapter.set(v),
    });

    /* -------------------- Date / DateTime --------------------------- */
    const registerDateKind = (kind) => {
        registerWidget(
            kind,
            ({ value, onChange, readOnly, dateFnsFormat, valueMode, ...rest }) => {
                const themed = usesSharedDesignSystem(useForgeTheme());
                const dateProps = buildDateProps({ type: kind, dateFnsFormat: dateFnsFormat ?? (themed ? kind === 'datetime' ? 'MM/dd/yyyy HH:mm' : 'MM/dd/yyyy' : undefined), valueMode }, { readOnly, properties: rest });
                return <CalendarInput
                    {...dateProps}
                    inputProps={{
                        ...(themed ? {leftIcon:<SharedIcon name="lucide:calendar" className="bp6-icon"/>} : {}),
                        id:rest.id,'aria-label':rest['aria-label'],'aria-labelledby':rest['aria-labelledby'],
                        'aria-describedby':rest['aria-describedby'],'aria-invalid':rest['aria-invalid'],
                        'aria-required':rest['aria-required'],required:rest.required,'data-forge-type':rest['data-forge-type'],
                        ...dateProps.inputProps,
                        readOnly: readOnly && !rest.disabled ? true : dateProps.inputProps?.readOnly,
                    }}
                    canClearSelection={dateProps.canClearSelection ?? (themed ? false : undefined)}
                    dayPickerProps={{...dateProps.dayPickerProps,
                        components:{...calendarComponents,...dateProps.dayPickerProps?.components},
                        ...(themed && kind === 'date' && dateProps.closeOnSelection !== false ? {classNames:{
                            ...dateProps.dayPickerProps?.classNames,
                            day:`${dateProps.dayPickerProps?.classNames?.day || 'rdp-day'} bp6-popover-dismiss`,
                        }} : {}),
                    }}
                    popoverProps={anchoredPopoverProps({captureDismiss:true,shouldReturnFocusOnClose:false,...dateProps.popoverProps})}
                    timezone={valueMode === 'civil' ? 'UTC' : rest.timezone}
                    value={normalizeDateInputValue(value, valueMode) || null}
                    onChange={(sel,isUserChange) => {if(isUserChange)onChange?.(serializeDateInputValue(sel, valueMode));}}
                />;
            },
            { framework: 'blueprint' }
        );

        registerEventAdapter(kind, {
            onChange: ({ adapter }) => (d) => adapter.set(d),
        });
    };

    registerDateKind('date');
    registerDateKind('datetime');

    /* -------------------- Date range ------------------------------- */
    registerWidget(
        'dateRange',
        ({
            value,
            onChange,
            readOnly,
            disabled,
            item,
            id,
            appearance,
            'aria-label': ariaLabel,
            'aria-labelledby': ariaLabelledBy,
            'aria-describedby': ariaDescribedBy,
            'aria-required': ariaRequired,
            'aria-invalid': ariaInvalid,
            'data-forge-widget': forgeWidget,
            'data-forge-control-id': forgeControlId,
            'data-forge-part': forgePart,
            'data-forge-field-track-control': fieldTrackControl,
        }) => {
            const range = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
            const start = String(range.start || '');
            const end = String(range.end || '');
            const invalid = !!start && !!end && start > end;
            const exposedInvalid = invalid || (fieldTrackControl ? ariaInvalid : false) || undefined;
            if (appearance === 'document') return <div className="forge-document-date-range" role="group"
                id={id ? `${id}-group` : undefined} aria-label={ariaLabel || item?.label || 'Date range'} aria-describedby={ariaDescribedBy}
                aria-invalid={exposedInvalid} aria-disabled={(readOnly || disabled) || undefined} data-forge-control-id={forgeControlId} data-forge-widget={forgeWidget} data-forge-part="group" data-forge-field-track-control={fieldTrackControl}>
                {[['start','Start date',start],['end','End date',end]].map(([edge,label,date]) => <label key={edge}>
                    <Typography as="span" typeRole="metadata">{label}</Typography>
                    <input id={id ? edge === 'start' ? id : `${id}-end` : undefined} type="date" aria-label={label} {...typographyProps('body')} data-forge-part="input"
                        aria-describedby={ariaDescribedBy} aria-required={ariaRequired} aria-invalid={exposedInvalid}
                        value={date} min={edge === 'end' ? start || undefined : undefined} max={edge === 'start' ? end || undefined : undefined}
                        readOnly={readOnly} disabled={disabled} onChange={event => onChange?.({...range,[edge]:event.target.value})}/>
                </label>)}
            </div>;
            const inputStyle = {
                minWidth: 0,
                width: '100%',
                borderRadius: 8,
            };
            return (
                <div
                    id={fieldTrackControl && id ? `${id}-group` : undefined}
                    role="group"
                    aria-label={fieldTrackControl
                        ? (ariaLabelledBy ? undefined : (ariaLabel || item?.label || item?.name || 'Date range'))
                        : (item?.label || item?.name || 'Date range')}
                    aria-labelledby={fieldTrackControl ? ariaLabelledBy : undefined}
                    aria-describedby={fieldTrackControl ? ariaDescribedBy : undefined}
                    aria-required={fieldTrackControl ? ariaRequired : undefined}
                    aria-invalid={exposedInvalid}
                    aria-disabled={fieldTrackControl ? ((readOnly || disabled) || undefined) : undefined}
                    data-forge-widget={fieldTrackControl ? forgeWidget : undefined}
                    data-forge-control-id={fieldTrackControl ? forgeControlId : undefined}
                    data-forge-part={fieldTrackControl ? forgePart : undefined}
                    data-forge-field-track-control={fieldTrackControl}
                    className={`forge-date-range-input${invalid ? ' is-invalid' : ''}`}
                    style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
                        alignItems: 'center',
                        gap: 10,
                        width: '100%',
                        padding: 10,
                        border: `1px solid ${invalid ? '#c23030' : '#cbd5e1'}`,
                        borderRadius: 10,
                        background: readOnly || disabled ? '#f4f6f8' : '#ffffff',
                    }}
                    title={invalid ? 'Start date must be on or before end date.' : undefined}
                >
                    <input
                        id={fieldTrackControl ? id : undefined}
                        className="bp6-input"
                        type="date"
                        aria-label="Start date"
                        aria-describedby={fieldTrackControl ? ariaDescribedBy : undefined}
                        aria-required={fieldTrackControl ? ariaRequired : undefined}
                        aria-invalid={fieldTrackControl ? exposedInvalid : undefined}
                        value={start}
                        max={end || undefined}
                        readOnly={readOnly}
                        disabled={disabled}
                        style={inputStyle}
                        onChange={(event) => onChange?.({ ...range, start: event.target.value })}
                    />
                    <span aria-hidden="true" style={{ color: '#64748b', fontWeight: 600 }}>to</span>
                    <input
                        id={fieldTrackControl && id ? `${id}-end` : undefined}
                        className="bp6-input"
                        type="date"
                        aria-label="End date"
                        aria-describedby={fieldTrackControl ? ariaDescribedBy : undefined}
                        aria-required={fieldTrackControl ? ariaRequired : undefined}
                        aria-invalid={fieldTrackControl ? exposedInvalid : undefined}
                        value={end}
                        min={start || undefined}
                        readOnly={readOnly}
                        disabled={disabled}
                        style={inputStyle}
                        onChange={(event) => onChange?.({ ...range, end: event.target.value })}
                    />
                </div>
            );
        },
        { framework: 'blueprint' }
    );

    registerEventAdapter('dateRange', {
        onChange: ({ adapter }) => (range) => adapter.set(range),
    });

    registerWidget('dateRangePreset', DateRangePresetInput, { framework: 'blueprint' });
    registerEventAdapter('dateRangePreset', {
        onChange: ({ adapter }) => (period) => adapter.set(period),
    });

    /* -------------------- Radio group ------------------------------- */
    registerWidget('radio', ({ value, onChange, readOnly, disabled, options = [], context, appearance, ...rest }) => {
        const visibleOptions = permittedOptions(options, context);
        if (String(appearance || '').toLowerCase() === 'segmented') {
            return (
                <div
                    role="group"
                    id={rest.id}
                    aria-errormessage={rest['aria-errormessage']}
                    className="forge-segmented-control"
                    aria-label={rest['aria-label'] || rest.item?.label}
                    aria-labelledby={rest['aria-labelledby']}
                    aria-describedby={rest['aria-describedby']}
                    data-forge-type={rest['data-forge-type']}
                >
                    {visibleOptions.map((opt) => {
                        const isActive = String(value) === String(opt.value);
                        return (
                            <button
                                key={opt.value}
                                type="button"
                                disabled={disabled || readOnly || opt.disabled}
                                aria-pressed={isActive}
                                className="forge-segmented-control__option"
                                data-forge-type={rest['data-forge-type']}
                                onClick={() => !disabled && !readOnly && !opt.disabled && onChange?.(opt.value)}
                            >
                                {opt.label || opt.value}
                            </button>
                        );
                    })}
                </div>
            );
        }
        return (
            <RadioGroup
                {...rest}
                disabled={disabled || readOnly}
                selectedValue={`${value}`}
                onChange={(e) => onChange?.(e)}
            >
                {visibleOptions.map((opt) => (
                    <Radio
                        key={opt.value}
                        className="forge-blueprint-radio-compat"
                        label={opt.label}
                        disabled={opt.disabled}
                        value={opt.value}
                    />
                ))}
            </RadioGroup>
        );
    }, { framework: 'blueprint' });

    registerEventAdapter('radio', {
        onChange: ({ adapter }) => (e) => adapter.set(e?.target?.value ?? e),
    });

    /* -------------------- TreeMultiSelect --------------------------- */
    registerWidget(
        'treeMultiSelect',
        (props) => {
            const { value = [], onChange, readOnly, options = [], separator, ...rest } = props
            const { properties = {} } = props
            const sep = (separator !== undefined && separator !== null) ? separator : (properties.separator || '_');
            return (<TreeMultiSelect
                {...rest}
                options={options}
                value={value}
                onChange={onChange}
                readOnly={readOnly}
                separator={sep}
            />)}
        ,
        { framework: 'blueprint' }
    );

    registerEventAdapter('treeMultiSelect', {
        onChange: ({ adapter }) => (vals) => adapter.set(vals),
    });

    /* -------------------- Classifier mapping ----------------------- */
    // Ensure descriptors that specify `type: "treeMultiSelect"` resolve
    // to this widget key when no explicit `widget` field is present.
    registerClassifier(
        (item) => {
            if (item?.type === 'treeMultiSelect') return 'treeMultiSelect';
        },
        { priority: 90 }
    );

    /* -------------------- Progress bar ------------------------------ */
    registerWidget('progressBar', ({ value = 0, ...rest }) => (
        <ProgressBar {...rest} value={value} />
    ), { framework: 'blueprint' });

    /* -------------------- Button ------------------------------------ */
    registerWidget('button', props => <ForgeButton {...props}/>, { framework: 'blueprint' });

    registerEventAdapter('button', {
        onClick: () => () => {},
    });

    /* -------------------- Label ------------------------------------- */
    registerWidget('label', ({ value, format, locale, timeZone, currency, item, hideLabel, ...rest }) => {
        const LabelComponent = rest.as ? Typography : Label;
        const labelProps = rest.as ? {...rest, typeRole: rest['data-forge-type'] || 'body'} : rest;
        const hasBoundValue = isDisplayValuePresent(value);
        const shouldRenderEmptyState = !!item?.dataField && !hasBoundValue;
        const inferredIdFormat = format === undefined && (
            /\bID\b/i.test(String(item?.label || ''))
            || /Id(Display)?$/i.test(String(item?.id || ''))
        )
            ? 'raw'
            : format;
        if (shouldRenderEmptyState) {
            return (
                <LabelComponent {...labelProps}>
                    <span style={{ color: 'var(--forge-text-secondary, #8a9ba8)', fontStyle: 'italic' }}>{resolveEmptyDisplayText(item)}</span>
                </LabelComponent>
            );
        }
        const mappedValue = mapDisplayValue(value, item?.valueMap);
        return (
            <LabelComponent {...labelProps}>{formatDisplayValue(mappedValue, inferredIdFormat, locale, {timeZone, currency})}</LabelComponent>
        );
    }, { framework: 'blueprint' });

    /* -------------------- Formula input ----------------------------- */
    // Keep the legacy `math` metadata key without loading MathQuill or
    // requiring browser globals during server-side rendering and tests.
    registerWidget('math', TextInput, { framework: 'blueprint' });

    registerEventAdapter('math', {
        onChange: ({ adapter }) => (latex) => adapter.set(latex),
    });

    /* -------------------- KeyValuePairs ------------------------------ */
    const KeyValuePairsComponent = ({ data = {}, onChange, readOnly }) => {
        const entries = Object.entries(data);
        const handleAdd = () => {
            onChange?.({ ...data, '': '' });
        };
        const handleChange = (k, v) => {
            const next = { ...data, [k]: v };
            onChange?.(next);
        };
        return (
            <div className="flex flex-col gap-1">
                {entries.map(([k, v], idx) => (
                    <div key={idx} className="flex gap-1">
                        <InputGroup
                            value={k}
                            readOnly={readOnly}
                            onChange={(e) => handleChange(e.target.value, v)}
                        />
                        <InputGroup
                            value={v}
                            readOnly={readOnly}
                            onChange={(e) => handleChange(k, e.target.value)}
                        />
                    </div>
                ))}
                {!readOnly && (
                    <Button icon={<SharedIcon name={"add"} className="bp6-icon"/>} minimal onClick={handleAdd} />
                )}
            </div>
        );
    };

    registerWidget('keyValuePairs', KeyValuePairsComponent, { framework: 'blueprint' });

    registerEventAdapter('keyValuePairs', {
        onChange: ({ adapter }) => (v) => adapter.set(v),
    });

    /* -------------------- Markdown (viewer) ------------------------ */
    registerWidget(
        'markdown',
        ({ value = '', ...rest }) => (
            <MarkdownView value={value ?? ''} {...rest} />
        ),
        { framework: 'blueprint' }
    );

    /* -------------------- Document (Markdown editor - EasyMDE) ---- */
    registerWidget(
        'document',
        ({ value = '', onChange, readOnly, disabled, options = {}, ...rest }) => (
            <MarkdownEditor
                value={value ?? ''}
                onChange={onChange}
                readOnly={readOnly}
                disabled={disabled}
                options={options}
                {...rest}
            />
        ),
        { framework: 'blueprint' }
    );

    registerEventAdapter('document', {
        onChange: ({ adapter }) => (v) => adapter.set(v),
    });
}

// Auto-register when the feature flag is active
// Always register blueprint pack (feature flag removed in Phase 5)
registerPack();

// Register Blueprint wrapper globally
registerWrapper('blueprint', (item, container, children, context, accessibility = {}) => {
        const inline = (item.labelPosition || container?.layout?.labelPosition) === 'left';
        const required = !!(item?.required || item?.properties?.required);
        const requiredEditable = required && !(accessibility.readOnly ?? item?.readOnly) && !(accessibility.disabled ?? item?.disabled);
        // Stand-alone controls like button can disable FormGroup
        if (item.isStandalone) return <>{children}{item.validationError && <div
            {...(item?.properties?.typographyRole ? typographyProps('metadata') : {})}
            id={accessibility.helperId} data-forge-part="validation-message" role="alert">{item.validationError}</div>}</>;

        return (
            <ForgeFormGroup
                feedbackRole={accessibility.feedbackRole}
                className={[
                    requiredEditable ? 'forge-required-input' : '',
                    item?.requiredState ? `forge-required-${item.requiredState}` : '',
                ].filter(Boolean).join(' ') || undefined}
                label={item.hideLabel ? undefined : item.label}
                required={required}
                help={item.tooltip}
                inline={inline}
                labelFor={accessibility.controlId || item.id}
                labelId={accessibility.labelId}
                helperId={accessibility.helperId}
                helperText={item.validationError || item.helperText || item.description}
                intent={item.validationError ? 'danger' : 'none'}
                style={{ marginBottom: 0 }}
            >
                {children}
            </ForgeFormGroup>
        );
});
