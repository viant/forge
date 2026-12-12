# Icon

Forge owns the registered Lucide glyphs in `src/components/Icon.jsx`. Use the
same component in every theme. Colors, size and stroke consume the existing
`--forge-icon-size`, `--forge-icon-stroke-width` and inherited `currentColor`
roles; do not select a glyph or interaction by theme name.

## Anatomy and variants

A glyph has a registered name, semantic size and either a meaningful label or
a decorative state. `label` exposes an informative image name; omit it beside
an already named field or action. An icon-only button needs its own accessible
action name. Icon has no independent hover, pressed, disabled or loading state:
the owning control supplies those states, focus and pointer/keyboard behavior.

```jsx
import {Icon, Button} from 'forge/components';
import {InputGroup, Callout, Button as NativeButton} from '@blueprintjs/core';

<Button icon="lucide:plus" onClick={addItem}>Add item</Button>
<InputGroup aria-label="Find item" leftIcon={<Icon name="lucide:search"/>}/>
<NativeButton icon={<Icon name="lucide:plus"/>} onClick={addItem}>Add item</NativeButton>
<Callout intent="warning" icon={<Icon name="lucide:triangle-alert"/>}>Review the existing warning.</Callout>
```

A raw string passed directly to a Blueprint icon prop uses Blueprint's own icon
resolver. Supply the Forge element through that existing React-node prop.
Keep native handlers, labels, disabled/loading state, focus and validation.
The authoring registry covers established editor actions (search, sharing,
add/remove, views/columns, branching, printing and section disclosure) without
changing action names or payloads. New code uses an explicit registered
`lucide:` name. Unknown unprefixed producer names retain the existing Blueprint
compatibility path; explicit unsupported Lucide names still fail visibly.
Validated authored drawing metadata remains drawing content, not an action-icon
replacement policy.

## Size and native control integration

The optional `size` prop preserves an explicitly declared glyph size. For
example, `<Icon name="lucide:chevron-down" size={12}/>` retains an existing
compact 12px glyph. Omit it for the theme's `--forge-icon-size` role. An explicit
size binds that same existing role and SVG dimensions; it does not create a new
token or alter the owning control's target size, padding or behavior. The rule
applies equally to registered glyphs and validated drawing metadata.

Preserve absent icon values and existing React elements when integrating with
Blueprint controls. Convert a present string through Icon; pass undefined, null,
false and existing elements through their original path. Reuse existing field
and toolbar icon resolvers rather than nesting another icon around their result.
When a Blueprint Icon receives a React node, its outer size and classes are not
applied; put the existing size and classes on the shared glyph itself.

The interactive SchemaExplorer glyph still uses its existing native style and
click owner. It is retained explicitly until a separate native adoption preserves
those callbacks; this release does not claim every library-owned glyph migrated.

## Remaining native scope

This adoption does not replace the underlying numeric stepper, Tag removal,
HTMLSelect, Tree caret or calendar internals. Some of these glyphs are fixed
inside the installed native control and have no per-icon configuration hook.
Do not patch dependencies, clone private render methods, overlay a CSS glyph,
remove stepper behavior or invent a parallel control to conceal that gap.
Confirm a supported native reuse path and obtain the required scoped approval
before extending a shared control. Keep unmigrated cases visible in the audit.
The standalone legacy Datly Studio shell and Chat-only consumers are outside
the AI Studio authoring audit; they are not claimed migrated here.

## Verification

`Icon.render.test.jsx` renders every registered name, informative/decorative
accessibility, the explicit unsupported-name error and drawing compatibility.
The local authoring audit additionally exercises native Button/InputGroup/
Callout icon nodes, array callbacks and disclosure state in Light/Dark,
Baseline and a contrasting future-theme identity. Native namespace, connector,
SQL workbench and editor tests retain producer-owned actions. Actual AI Studio
Light/Dark and 390px form captures qualify rendered coverage separately from
source-only and data-dependent paths.

## Additional navigation glyphs

The existing Icon registry includes `lucide:chart-no-axes-column`,
`lucide:key-round` and `lucide:users-round`. They use the same Lucide stroke,
currentColor, semantic sizing, accessibility and Light/Dark states as every
other named icon. Hosts supply destination labels and icon names through their
navigation metadata; these glyphs introduce no application-specific behavior.
The Icon catalog lists them through its existing `iconNames` source.
