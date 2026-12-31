# Parked experimental capture

This folder keeps the Windows Graphics Capture helper that Exile Tray Test offered as Experimental version from 0.5.5 through 0.5.7.

## What it was

`native/exile-capture.cpp` built `exile-capture.exe`. `src/main/captureClient.ts` talked to that helper. Options had an Experimental version checkbox, off by default. When the checkbox was on, watch and scan captures used the helper. If the helper failed, the app switched back to the safe PrintWindow capture.

## Why it is parked

A live test showed the helper can capture the game, and each picture freezes the screen like PrintScreen. Safe capture stays smooth. Exile Tray Test 0.5.8 uses only the safe capture. The helper, its checkbox, its settings, its fallback, and `exile-capture.log` are out of the app.

## Last known state

- The helper answered PING and returned binary bytes under Wine.
- The client assembled a large reply from small chunks.
- A live capture succeeded, and the screen froze on each picture.
- Safe PrintWindow capture did not freeze the screen.

These files are not part of the build, the packaged app, or the test suite.
