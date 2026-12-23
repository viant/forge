import React, {useState} from 'react';
import Button from '../Button.jsx';
import {ChartSeriesTooltip} from '../ChartTooltip.jsx';
import Popover from '../Popover.jsx';
import Typography from '../Typography.jsx';
import {WORLD_COUNTRY_PATHS, countryDisplayName, countryRegionsByKey} from './worldCountryModel.js';

const initialCenter = [480, 250];
const panKeys = {ArrowLeft: [-25, 0], ArrowRight: [25, 0], ArrowUp: [0, -25], ArrowDown: [0, 25]};

function CountryTooltip({inspection, region, label, onDismiss}) {
  const {country, x, y} = inspection;
  const value = Number.isFinite(region?.rawValue) ? region.displayValue : 'No data';
  return (
    <Popover isOpen minimal placement="top" interactionKind="hover-target" enforceFocus={false}
      autoFocus={false} shouldReturnFocusOnClose={false} canEscapeKeyClose transitionDuration={0}
      onInteraction={open => {if (!open) onDismiss();}}
      popoverClassName="forge-report-country-tooltip" portalClassName="forge-report-country-tooltip-portal"
      content={<ChartSeriesTooltip active label={country} formatLabel={countryDisplayName} payload={[{value}]}
        describeSeries={item => ({key: 'value', label, value: item.value, color: region?.color || 'var(--forge-border-color)'})}/>}
      renderTarget={({ref}) => <span ref={ref} aria-hidden="true" className="forge-report-country-tooltip-anchor"
        style={{left: x, top: y}}/>}/>
  );
}

export default function WorldCountryMap({regions = [], title = 'Country map', onSelect, ranking = false, metricLabel, legend}) {
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState(initialCenter);
  const [drag, setDrag] = useState(null);
  const [inspection, setInspection] = useState(null);
  const byKey = countryRegionsByKey(regions);
  const mapped = new Set(WORLD_COUNTRY_PATHS.map(country => country.key));
  const unmatched = [...byKey.keys()].filter(key => !mapped.has(key));
  const dismissInspection = () => setInspection(null);

  function inspect(event, country, source) {
    if (!ranking || drag || (event.type === 'pointerenter' && event.pointerType === 'touch')) return;
    const bounds = event.currentTarget.ownerSVGElement.getBoundingClientRect();
    const mark = source === 'focus' ? event.target.getBoundingClientRect() : null;
    const x = mark ? mark.left + mark.width / 2 : event.clientX;
    const y = mark ? mark.top + mark.height / 2 : event.clientY;
    setInspection({country, source,
      x: Math.max(0, Math.min(bounds.width, x - bounds.left)),
      y: Math.max(0, Math.min(bounds.height, y - bounds.top))});
  }

  function endInspection(source) {
    setInspection(current => current?.source === source ? null : current);
  }

  function handlePointerDown(event) {
    if (zoom <= 1) return;
    dismissInspection();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({x: event.clientX, y: event.clientY, center});
  }

  function handlePointerMove(event) {
    if (!drag) return;
    const scale = 960 / zoom / event.currentTarget.getBoundingClientRect().width;
    setCenter([drag.center[0] - (event.clientX - drag.x) * scale, drag.center[1] - (event.clientY - drag.y) * scale]);
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape' && inspection) {
      event.preventDefault();
      event.stopPropagation();
      dismissInspection();
      return;
    }
    const delta = panKeys[event.key];
    if (!delta || zoom <= 1) return;
    event.preventDefault();
    dismissInspection();
    setCenter(value => [value[0] + delta[0], value[1] + delta[1]]);
  }

  function changeZoom(change) {
    dismissInspection();
    setZoom(value => Math.max(1, Math.min(3, value + change)));
  }

  const controls = (
    <div role="group" aria-label="Map controls" className="forge-report-world-map-controls">
      <Button variant="ghost" size="compact" hideLabel icon="lucide:zoom-in" aria-label="Zoom in map"
        disabled={zoom >= 3} onClick={() => changeZoom(.5)}/>
      <Button variant="ghost" size="compact" hideLabel icon="lucide:zoom-out" aria-label="Zoom out map"
        disabled={zoom <= 1} onClick={() => changeZoom(-.5)}/>
      <Button variant="ghost" size="compact" onClick={() => {dismissInspection(); setZoom(1); setCenter(initialCenter);}}>Reset map</Button>
    </div>
  );
  const credit = <Typography as="small" typeRole="caption" className="forge-report-world-map-credit">Natural Earth country boundaries</Typography>;
  const map = (
    <svg role="list" aria-label={title} tabIndex={0} viewBox={[center[0] - 480 / zoom, center[1] - 250 / zoom, 960 / zoom, 500 / zoom].join(' ')}
      onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)} onKeyDown={handleKeyDown}>
      {WORLD_COUNTRY_PATHS.map(country => {
        const region = byKey.get(country.key);
        const inspectionCountry = region?.label ? {...country, label: region.label} : country;
        const label = (ranking ? countryDisplayName(inspectionCountry) : country.label) + ': ' + (region?.displayValue || 'No data');
        const select = (event, source = 'pointer') => {
          if (!region) return;
          onSelect?.({...region, label: country.label});
          inspect(event, inspectionCountry, source);
        };
        const inspectionHandlers = ranking ? {
          onPointerEnter: event => inspect(event, inspectionCountry, 'pointer'),
          onPointerLeave: () => endInspection('pointer'),
          onFocus: event => inspect(event, inspectionCountry, 'focus'),
          onBlur: () => endInspection('focus'),
        } : {};
        return (
          <g key={country.key + ':' + country.label} {...inspectionHandlers}>
            <path d={country.path} role="listitem" aria-label={label} tabIndex={region ? 0 : undefined}
              fill={region?.color || 'var(--forge-report-surface-subtle, #e6edf2)'} stroke="var(--forge-report-border, #bccbd6)" strokeWidth={.65}
              style={{cursor: region ? 'pointer' : 'default'}} onClick={select}
              onKeyDown={event => {if (region && ['Enter', ' '].includes(event.key)) {event.preventDefault(); select(event, 'focus');}}}>
              {!ranking && <title>{label}</title>}
            </path>
            {region && country.small ? <circle cx={country.center[0]} cy={country.center[1]} r={2.5} fill={region.color}
              stroke="var(--forge-text-inverse, #fff)" strokeWidth={.6} onClick={select} style={{cursor: 'pointer'}}>
              {!ranking && <title>{label}</title>}
            </circle> : null}
          </g>
        );
      })}
    </svg>
  );

  return (
    <div className={'forge-report-world-map' + (ranking ? ' forge-report-world-map--ranking' : '')}>
      {ranking ? <>
        <div className="forge-report-world-map-surface">
          {map}
          {inspection && <CountryTooltip inspection={inspection} region={byKey.get(inspection.country.key)}
            label={metricLabel} onDismiss={dismissInspection}/>}
        </div>
        <div className="forge-report-world-map-footer">
          {legend}
          {controls}
          {credit}
        </div>
      </> : <>{controls}{map}{credit}</>}
      {unmatched.length ? <Typography as="p" typeRole="body" role="status">No boundary for {unmatched.join(', ')}. Values remain in the report.</Typography> : null}
    </div>
  );
}
