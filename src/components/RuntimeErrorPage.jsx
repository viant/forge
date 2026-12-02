import React from 'react';
import Button from './Button.jsx';
import Typography from './Typography.jsx';
import './runtimeErrorPage.css';

const presets = Object.freeze({
  'not-found': Object.freeze({
    statusCode: 404,
    tone: 'muted',
    title: 'Page not found',
    description: 'The page you are looking for does not exist or has been moved. Check the URL, or head back to safety.',
    actionLabel: 'Go Home',
  }),
  unavailable: Object.freeze({
    statusCode: 503,
    tone: 'danger',
    title: 'Service unavailable',
    description: 'The service is temporarily unavailable. Try again in a moment, or return to a safe page.',
    actionLabel: 'Try again',
  }),
  'access-denied': Object.freeze({
    statusCode: 403,
    tone: 'muted',
    title: 'Access denied',
    description: 'You do not have permission to open this resource. Return home, or go back to the previous page.',
    actionLabel: 'Go Home',
  }),
  'sign-in-required': Object.freeze({
    statusCode: 401,
    tone: 'muted',
    title: 'Sign in required',
    description: 'Authenticate to continue to this workspace, or go back to the previous page.',
    actionLabel: 'Sign in',
  }),
  unexpected: Object.freeze({
    statusCode: 500,
    tone: 'danger',
    title: 'Something went wrong',
    description: 'An unexpected error interrupted this page. Try again, or go back to the previous page.',
    actionLabel: 'Try again',
  }),
});

const kinds = Object.freeze(Object.keys(presets));
const tones = Object.freeze(['muted', 'danger']);

/**
 * Full-page runtime failure. Own centered page anatomy — not Empty State.
 * Shared across themes — semantic canvas/type/status roles only; no brand gates.
 */
export default function RuntimeErrorPage({
  kind = 'not-found',
  statusCode,
  title,
  description,
  actionLabel,
  onAction,
  actionVariant = 'ghost',
  tone,
  className = '',
  children,
}) {
  if (!kinds.includes(kind)) throw new Error(`Unsupported RuntimeErrorPage kind: ${kind}`);
  const preset = presets[kind];
  const resolvedTone = tone || preset.tone;
  if (!tones.includes(resolvedTone)) throw new Error(`Unsupported RuntimeErrorPage tone: ${resolvedTone}`);

  const resolvedCode = statusCode ?? preset.statusCode;
  const resolvedTitle = title || preset.title;
  const resolvedDescription = description || preset.description;
  const resolvedAction = actionLabel || preset.actionLabel;
  const titleId = 'forge-runtime-error-title';

  return (
    <main
      className={[
        'forge-runtime-error-page',
        `forge-runtime-error-page--${resolvedTone}`,
        className,
      ].filter(Boolean).join(' ')}
      data-forge-error-kind={kind}
      data-forge-tone={resolvedTone}
      data-forge-status-code={resolvedCode || undefined}
      aria-labelledby={titleId}
    >
      <div className="forge-runtime-error-page__content">
        {resolvedCode ? (
          <p className="forge-runtime-error-page__code" aria-hidden="true">
            {resolvedCode}
          </p>
        ) : null}
        <Typography as="h1" typeRole="display" id={titleId} className="forge-runtime-error-page__title">
          {resolvedTitle}
        </Typography>
        {resolvedDescription ? (
          <Typography as="p" typeRole="body" className="forge-runtime-error-page__description">
            {resolvedDescription}
          </Typography>
        ) : null}
        {children}
        {resolvedAction && typeof onAction === 'function' ? (
          <div className="forge-runtime-error-page__actions">
            <Button variant={actionVariant} onClick={onAction}>
              {resolvedAction}
            </Button>
          </div>
        ) : null}
      </div>
    </main>
  );
}

export {presets as runtimeErrorPagePresets, kinds as runtimeErrorPageKinds};
