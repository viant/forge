import {describe, expect, it} from 'vitest';
import {resolveButtonIcon, resolveButtonPressed, iconColumnAlignment} from './buttonIcon.js';

describe('iconColumnAlignment', () => {
    it('centers unnamed icon columns without relying on a business field or icon name', () => {
        expect(iconColumnAlignment({id: 'first', icon: 'star'})).toBe('center');
        expect(iconColumnAlignment({id: 'second', icon: 'heart', type: 'button'})).toBe('center');
        expect(iconColumnAlignment({multiSelect: true, icon: 'check'})).toBeUndefined();
        expect(iconColumnAlignment({name: 'Action', icon: 'star'})).toBeUndefined();
    });
    it('preserves explicitly declared alignment', () => {
        expect(iconColumnAlignment({icon: 'star', align: 'left'})).toBe('left');
        expect(iconColumnAlignment({icon: 'star', align: 'right'})).toBe('right');
    });
});

describe('resolveButtonIcon', () => {
    it('uses the computed cell value when requested', () => {
        expect(resolveButtonIcon({iconFromValue: true}, 'star', 'star-empty')).toBe('star');
    });

    it('preserves the configured icon by default', () => {
        expect(resolveButtonIcon({}, 'star', 'star-empty')).toBe('star-empty');
    });
});

describe('resolveButtonPressed', () => {
    it('maps a declared toggle value to accessible pressed state', () => {
        expect(resolveButtonPressed({pressedWhenValue: 'star'}, 'star')).toBe(true);
        expect(resolveButtonPressed({pressedWhenValue: 'star'}, 'star-empty')).toBe(false);
        expect(resolveButtonPressed({}, 'star')).toBeUndefined();
    });
});
