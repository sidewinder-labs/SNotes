# SNotes browser tests

Headless-Chromium regression tests (Playwright, Python).

    pip install playwright && playwright install chromium
    python3 tests/test_app.py    # rendering, XSS, trash/undo, storage, merge logic
    python3 tests/test_sync.py   # two-device Google Drive sync against a mocked Drive API

The tests load `app.js` as a classic script (test-only) so internal functions can be called.
