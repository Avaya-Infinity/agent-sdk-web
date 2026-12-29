# Change Log

## v1.0.1 (22/12/2026)

- Add `ReasonType.ACW` as an observable-only status (`user.currentStatus` / `USER_STATUS_CHANGED`); not assignable via `changeStatus` or `loginToCx`
- `canBlindTransfer()` / `canAttendedTransfer()` (and transfer methods) now allow transfer while the interaction is on hold
- Attended transfer to a queue rejects when a conference/viewer restriction applies (even if `canAttendedTransfer()` is true)
- `INTERACTION_VIEWER_REMOVED` (and related viewer-left-call behavior) emitted more reliably for Elite conference viewer removals
- Elite viewer mute/remove now requires the corresponding queue permissions (`viewer.canMute()` / `viewer.canRemove()`)

## v1.0.0 (29/09/2026)

- Introduction of Avaya Infinity Agent SDK.
