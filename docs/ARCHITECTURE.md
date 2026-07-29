# Architecture

## Purpose

This project exposes RTSP cameras to ONVIF clients, including UniFi Protect.
The ONVIF layer is camera-family agnostic. Manufacturer-specific behavior is
implemented behind camera adapters.

## Major components

### ONVIF server

The ONVIF server owns:

- WS-Discovery
- Device service
- Media service
- Events service
- PTZ service when enabled
- HTTP snapshot endpoint

The ONVIF layer must not contain camera-vendor CGI details.

### Camera adapter

`src/camera/camera-adapter.js` defines the optional camera capability contract.

Current capabilities are:

```js
getPtzController()
async getSnapshot()
startEvents(publish)
async close()
```

Adapters return `null` or perform no work when a capability is unsupported.
This lets the ONVIF layer remain usable with RTSP-only cameras.

### Camera factory

The camera factory selects an adapter from configuration and returns either:

- a configured adapter instance; or
- `null` when camera-specific integration is disabled.

Unsupported adapter names must fail during startup rather than silently falling
back to incomplete behavior.

### Reolink adapter

The Reolink adapter composes:

- `ReolinkClient`
- PTZ controller
- motion controller
- analytics controller
- live snapshot support

The adapter delegates camera operations to those components and coordinates
their lifecycle.

### Reolink client

The shared Reolink client owns:

- HTTP and HTTPS transport
- redirect handling
- login and token renewal
- JSON API commands
- binary snapshot requests

Snapshot requests reuse the authenticated session token. Camera credentials
must not be added to snapshot URLs.

## Request and event flows

### Live stream

1. An ONVIF client calls `GetStreamUri`.
2. The media service returns the configured RTSP proxy URI.
3. The client opens the RTSP stream through the bridge.

### Snapshot

1. An ONVIF client calls `GetSnapshotUri`.
2. The media service returns the bridge `/snapshot.png` endpoint.
3. The HTTP server calls `camera.getSnapshot()`.
4. The Reolink adapter delegates to `ReolinkClient`.
5. The client authenticates and requests `cmd=Snap`.
6. The bridge validates the JPEG and returns it with no-cache headers.

When no camera adapter is configured, the endpoint retains the bundled PNG
fallback. When a configured live capture fails, the endpoint returns HTTP 502
instead of presenting stale data as a successful live image.

### Motion and analytics events

1. The Reolink motion and analytics controllers poll camera state.
2. Controllers publish only state transitions.
3. The event manager copies each event to every active subscription queue.
4. Protect calls `PullMessages`.
5. The events service returns ONVIF notifications in queue order.

Controllers prevent overlapping polls and clear their timers during shutdown.

### PullPoint subscription lifecycle

The event manager supports:

- create
- renew
- pull
- unsubscribe
- expiration

Each subscription has its own queue. Publishing to one subscription must not
consume or alter another subscription's messages.

### PTZ and native presets

The ONVIF PTZ service delegates movement and preset operations to the adapter's
PTZ controller. Reolink-specific native preset synchronization remains behind
that controller.

The ONVIF service must not depend on Reolink preset IDs or CGI command names.

## Error boundaries

Expected failures should be reported at the closest useful boundary:

- invalid configuration: fail startup
- unsupported optional capability: return `null` or omit the service
- camera API failure: reject with a descriptive error
- snapshot capture failure: HTTP 502
