import {resolveKey} from "../../utils/selector.js";

export const normalizeRuleList = (rules) => {
    if (!Array.isArray(rules)) return [];
    return rules.filter((rule) => rule && typeof rule === "object");
};

const asComparable = (value) => {
    if (value === undefined || value === null) return "";
    return String(value).trim().toLowerCase();
};

export const ruleField = (rule) => rule.field || rule.columnId || rule.column || rule.id;

const greaterThan = (a, b) => Number.isFinite(a) && Number.isFinite(b) && a > b;
const greaterOrEqual = (a, b) => Number.isFinite(a) && Number.isFinite(b) && a >= b;
const lessThan = (a, b) => Number.isFinite(a) && Number.isFinite(b) && a < b;
const lessOrEqual = (a, b) => Number.isFinite(a) && Number.isFinite(b) && a <= b;

// Filter templates and formatting rules share numeric operator semantics.
export function numericComparator(operator) {
    switch (operator) {
        case ">":
        case "gt":
        case "greater_than":
        case "greater-than":
            return greaterThan;
        case ">=":
        case "gte":
        case "greater_or_equal":
        case "greater-or-equal":
            return greaterOrEqual;
        case "<":
        case "lt":
        case "less_than":
        case "less-than":
            return lessThan;
        case "<=":
        case "lte":
        case "less_or_equal":
        case "less-or-equal":
            return lessOrEqual;
        default: return undefined;
    }
}

export const ruleMatches = (row, rule) => {
    const field = ruleField(rule);
    if (!field) return false;
    const actual = resolveKey(row, field);
    const operator = String(rule.operator || rule.op || "equals").trim().toLowerCase();
    const expected = rule.value;
    const expectedValues = Array.isArray(rule.values) ? rule.values : (Array.isArray(expected) ? expected : [expected]);
    if (!Array.isArray(rule.values) && expected === undefined) return false;
    const actualNumber = actual == null || (typeof actual === 'string' && actual.trim() === '') ? NaN : Number(actual);
    const firstExpectedNumber = Number(expectedValues[0]);

    switch (operator) {
        case "between": {
            const upper = Number(expectedValues[1]);
            return expectedValues.length === 2 && Number.isFinite(actualNumber)
                && Number.isFinite(firstExpectedNumber) && Number.isFinite(upper)
                && actualNumber >= firstExpectedNumber && actualNumber <= upper;
        }
        case "=":
        case "eq":
        case "equal":
        case "equals":
            return expectedValues.some((value) => asComparable(actual) === asComparable(value));
        case "!=":
        case "neq":
        case "not_equal":
        case "not-equal":
        case "not_equals":
        case "not-equals":
            return expectedValues.every((value) => asComparable(actual) !== asComparable(value));
        case "in":
            return expectedValues.some((value) => asComparable(actual) === asComparable(value));
        case "contains":
            return expectedValues.some((value) => asComparable(actual).includes(asComparable(value)));
        default:
            return numericComparator(operator)?.(actualNumber, firstExpectedNumber) ?? false;
    }
};

export const mergeStyles = (rules) => {
    return rules.reduce((acc, rule) => ({...acc, ...(rule.style || {})}), {});
};

export const mergeClassNames = (rules) => {
    return rules
        .map((rule) => rule.className)
        .filter(Boolean)
        .join(" ");
};

export const matchingRules = (row, rules, target, colId) => {
    return normalizeRuleList(rules).filter((rule) => {
        const appliesTo = String(rule.target || "row").trim().toLowerCase();
        if (target === "row" && appliesTo !== "row") return false;
        if (target === "cell") {
            if (appliesTo !== "cell" && appliesTo !== "column") return false;
            const ruleCol = rule.columnId || rule.column || rule.cell;
            if (ruleCol && ruleCol !== colId) return false;
            if (!ruleCol && ruleField(rule) !== colId) return false;
        }
        return ruleMatches(row, rule);
    });
};
