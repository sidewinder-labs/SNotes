# SNotes browser tests

Headless-Chromium regression tests (Playwright, Python).

    pip install playwright && playwright install chromium
    python3 tests/test_app.py    # rendering, XSS, trash/undo, storage, merge logic
    python3 tests/test_sync.py   # two-device Google Drive sync against a mocked Drive API
    python3 tests/test_phone.py  # phone layout at 390px, then resize to tablet

The tests load `app.js` as a classic script (test-only) so internal functions can be called.
