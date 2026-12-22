# Media manifest previews

Web forms, desktop tables and responsive cards can opt in to the existing
`mediaPreview` control with a VAST or DAAST source. The popover defers loading
until it opens. A directly rendered preview resolves its source when mounted.

```yaml
kind: vast
identity: example-1
title: Example
mediaType: video
url: https://example.test/media.xml
details:
  - {label: Duration, value: 15s}
```

For inline input, provide `xml` in place of `url`. Inline input takes precedence.
An explicit `mediaType` of `audio` or `video` enables playback. A legacy VAST
link without a type keeps its previous behavior. Keep the same identity while the
selection is unchanged. A new source cancels outstanding work. Returning to the
player after inspecting a companion reuses the resolved document.

The player follows at most five nested wrappers, caps each document at 2 MiB
and limits loading to 15 seconds. Browser fetches omit credentials and require
cross-origin access where applicable. A secure page upgrades HTTP media URLs.
Use the existing source of user permissions before supplying preview data.

The player renders browser-supported media, images and sandboxed companion
frames. It displays XML as text, ignores tracking and click instructions, and
does not execute interactive ad scripts. Script-only content displays an
unavailable message. No script SDK or publisher delivery is involved.
