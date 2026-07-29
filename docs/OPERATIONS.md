# Operations and validation

## Pre-change safety

Run all repository commands from the project checkout:

```bash
cd /opt/trackmix/rtsp-to-onvif
git status --short
git branch --show-current
```

Do not stash or remove bind-mounted configuration files while their containers
exist. If a bind source path disappears, Docker may recreate it as a directory,
causing startup to fail with `EISDIR`.

Local camera configuration and inventory files should remain untracked.

## Required validation

Before rebuilding a container:

```bash
npm run check
npm test
git diff --check
git diff --stat
```

A change is not ready to deploy unless every command succeeds.

## Container rebuild

Example for the RLC-833A test service:

```bash
cd /opt/trackmix

docker compose build rlc833a-test
docker compose up -d --force-recreate rlc833a-test

sleep 10

docker inspect rlc833a-test \
  --format 'status={{.State.Status}} restart={{.State.Restarting}} exit={{.State.ExitCode}}'

docker logs --tail=150 rlc833a-test
```

Expected state:

```text
status=running restart=false exit=0
```

## Snapshot validation

Request the bridge endpoint:

```bash
curl -v \
  --output /tmp/camera-live-snapshot.jpg \
  http://BRIDGE_IP:ONVIF_HTTP_PORT/snapshot.png

file /tmp/camera-live-snapshot.jpg
ls -lh /tmp/camera-live-snapshot.jpg
```

Expected response:

```text
HTTP/1.1 200 OK
Content-Type: image/jpeg
Cache-Control: no-store, no-cache, must-revalidate
```

The downloaded file must be recognized as JPEG image data.

Confirm the endpoint is live:

```bash
curl -s \
  http://BRIDGE_IP:ONVIF_HTTP_PORT/snapshot.png \
  -o /tmp/snapshot-1.jpg

sleep 3

curl -s \
  http://BRIDGE_IP:ONVIF_HTTP_PORT/snapshot.png \
  -o /tmp/snapshot-2.jpg

sha256sum /tmp/snapshot-1.jpg /tmp/snapshot-2.jpg
```

Hashes normally differ when the scene or timestamp overlay changes.

Relevant logs:

```bash
docker logs --since=5m rlc833a-test 2>&1 \
  | grep -E 'SNAPSHOT|Reolink snapshot|HTTP: GET /snapshot'
```

Successful capture:

```text
SNAPSHOT: served live image/jpeg (... bytes)
HTTP: GET /snapshot.png completed with 200
```

## Protect event validation

Follow event and snapshot traffic:

```bash
docker logs -f rlc833a-test 2>&1 \
  | grep -E 'EVENTS|SNAPSHOT|GET /snapshot'
```

Then:

1. Open the camera in Protect.
2. Trigger one motion event.
3. Trigger one person event when analytics are enabled.
4. Confirm Protect pulls an event message.
5. Confirm Protect requests `/snapshot.png`.
6. Confirm the request completes with HTTP 200.
7. Confirm the event card contains a thumbnail.

## Restart recovery

Restart the bridge:

```bash
cd /opt/trackmix
docker compose restart rlc833a-test
```

After restart:

1. Confirm the container remains running.
2. Confirm Protect recreates or renews its PullPoint subscription.
3. Trigger motion once.
4. Confirm the event is delivered.
5. Confirm a live snapshot is requested successfully.

## PTZ and preset validation

After changes that affect PTZ:

1. Test pan, tilt, zoom, and stop as supported by the camera.
2. Confirm unsupported axes are not advertised.
3. Recall an existing native preset.
4. Add or rename a native preset when applicable.
5. Confirm synchronized ONVIF tokens remain stable.
6. Restart the bridge and verify mappings are preserved.

Do not change camera presets while diagnosing unrelated event or snapshot
behavior.

## Commit workflow

Stage only intended source and test files:

```bash
git status --short
git diff --check
git add PATHS...
git diff --cached --check
git diff --cached --stat
git commit -m "Describe the change"
```

Verify:
