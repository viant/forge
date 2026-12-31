import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import './index.jsx';
import {getWidget} from '../../runtime/widgetRegistry.jsx';
import {resolveNumericInputMinorStepSize} from './numericInputSteps.js';

assert.equal(resolveNumericInputMinorStepSize(0.01, undefined), 0.01);
assert.equal(resolveNumericInputMinorStepSize(1, undefined), 0.1);
assert.equal(resolveNumericInputMinorStepSize(0.01, 0.005), 0.005);
assert.equal(resolveNumericInputMinorStepSize(undefined, undefined), undefined);

const CurrencyInput = getWidget('currency');
const NumberInput = getWidget('number');
const emptyNullableNumber = NumberInput({value: '', nullable: true, min: 1});
assert.equal(emptyNullableNumber.props.value, '');
assert.equal(emptyNullableNumber.props.min, undefined);
let clearedNumber = 'not-cleared';
NumberInput({value: '', nullable: true, min: 1, onValueChange: (value) => { clearedNumber = value; }}).props.onValueChange(NaN, '');
assert.equal(clearedNumber, null);
let clearedRequiredNumber = 'not-cleared';
NumberInput({value: 101, onValueChange: value => { clearedRequiredNumber = value; }}).props.onValueChange(NaN, '');
assert.equal(clearedRequiredNumber, '', 'required number edits retain an empty draft instead of publishing NaN');
NumberInput({value: 101, onValueChange: value => { clearedRequiredNumber = value; }}).props.onValueChange(NaN, 'NaN');
assert.equal(clearedRequiredNumber, '', 'Blueprint NaN text must not poison a required number draft');
NumberInput({value: 101, onValueChange: value => { clearedRequiredNumber = value; }}).props.onValueChange(NaN, '-');
assert.equal(clearedRequiredNumber, '-', 'partial negative numeric text remains editable');

const defaultStepElement = CurrencyInput({value: 12.34, stepSize: 0.01, currency: 'USD'});
assert.equal(defaultStepElement.props.stepSize, 0.01);
assert.equal(defaultStepElement.props.minorStepSize, 0.01);
const registeredCurrency = {fill: true};
assert.match(CurrencyInput(registeredCurrency).props.className, /\bforge-number-input\b/);
const moneyAppearance = CurrencyInput({...registeredCurrency, appearance:'money'});
assert.match(moneyAppearance.props.className, /\bforge-adorned-input\b/);
assert.doesNotMatch(moneyAppearance.props.className, /\bforge-number-input\b/);
assert.equal(moneyAppearance.props.buttonPosition, 'none');
assert.equal(moneyAppearance.props['data-forge-type'], 'body', 'amount uses the body role by default');
assert.equal(moneyAppearance.props.rightElement.props['data-forge-type'], 'body', 'fixed currency follows amount typography');
const themedMoney = CurrencyInput({appearance: 'money', 'data-forge-type': 'metric',
    currencyOptions: [{code: 'USD', name: 'Dollar'}], onCurrencyChange() {}});
assert.equal(themedMoney.props['data-forge-type'], 'metric', 'explicit amount role takes precedence');
assert.equal(themedMoney.props.rightElement.props.typeRole, 'metric', 'selectable currency follows amount typography');
assert.equal(defaultStepElement.props['data-forge-type'], undefined, 'plain currency retains native input styling');


const explicitStepElement = CurrencyInput({
    value: 12.34,
    stepSize: 0.01,
    minorStepSize: 0.005,
    majorStepSize: 1,
    currency: 'USD',
});
assert.equal(explicitStepElement.props.stepSize, 0.01);
assert.equal(explicitStepElement.props.minorStepSize, 0.005);
assert.equal(explicitStepElement.props.majorStepSize, 1);
const emptyNullableCurrency = CurrencyInput({value: '', nullable: true, min: 0.01, currency: 'USD'});
assert.equal(emptyNullableCurrency.props.value, '');
assert.equal(emptyNullableCurrency.props.min, undefined);
let clearedRequiredCurrency = 'not-cleared';
CurrencyInput({value: 101, currency: 'USD', onValueChange: value => { clearedRequiredCurrency = value; }}).props.onValueChange(NaN, '');
assert.equal(clearedRequiredCurrency, '', 'required currency edits retain an empty draft instead of publishing NaN');
CurrencyInput({value: 101, currency: 'USD', onValueChange: value => { clearedRequiredCurrency = value; }}).props.onValueChange(NaN, 'NaN');
assert.equal(clearedRequiredCurrency, '', 'Blueprint NaN text must not poison a required currency draft');

const validationErrors = [];
const originalError = console.error;
console.error = (...args) => validationErrors.push(args.map(String).join(' '));
try {
    const markup = renderToStaticMarkup(<CurrencyInput value={12.34} stepSize={0.01} currency="USD"/>);
    assert.match(markup, /Amount \(USD\)/);
    renderToStaticMarkup(
        <CurrencyInput value={12.34} stepSize={0.01} minorStepSize={0.005} majorStepSize={1} currency="USD"/>,
    );
} finally {
    console.error = originalError;
}
assert.doesNotMatch(validationErrors.join('\n'), /NumericInput.*minorStepSize/);

console.log('currency input step/render contract passed');
