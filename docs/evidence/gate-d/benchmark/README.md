# Pairing benchmark records

Made on 2026-12-30, 100 pairings after a warm-up of 10: the phone records from commit `e32410e13687064f820c55c22eb560c2686b5544`, the browser records from `41693ed9c16947d63455276e537dea3e211f9f37`, whose change is in how the benchmark page draws its code. `docs/checks/pairing_benchmark.py` judges each record: all four pass, with every time below 2 ms.

| Record | Conditions |
| --- | --- |
| `phone-oneplus-6t.json` | the debug app; screen on, USB power, thermal status 0 before and after, battery 29.1 °C |
| `phone-ne2215.json` | the debug app; screen on, USB power, thermal status 0 before and after, battery 31.6 °C |
| `browser-windows.json` | Chrome for Testing, headless, on the Windows computer |
| `browser-macos.json` | Google Chrome on the Mac |

Not shown: phones slower than the OnePlus 6T.
