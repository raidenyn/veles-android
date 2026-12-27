# Long campaign run

Commit: `01ca1f268286236bbabd34d754b9281e5067f2fa`, clean working tree. Computer: the Linux development container (not a phone or a
browser), 2026-12-27. The frozen commit
of the device runs, `7707b4f131b477c084bce02d0acbb4189cecf519`, adds only this record to it. rustc 1.100.1, Node 26.15.1, OpenJDK 21.0.13.1.

Result: no finding. A clean bounded run is not proof that no failing input exists.

## Phone, extension and crypto core

`VELES_CAMPAIGN_RUNS=20`: each campaign ran twenty times its normal count. The crypto core ran as
`cargo test --locked changed_exchanges -- --nocapture` in `rust/`. The counts are the lines the
campaigns printed.

| Part | Campaign | Seed | Runs |
| --- | --- | --- | --- |
| extension | history | 1398034258 | 400000 |
| extension | bridge | 1145389892 | 400000 |
| extension | first-messages | 1145389892 | 400000 |
| extension | engine | 1397052243 | 6000 |
| extension | copy-setting | 1398034258 | 400000 |
| extension | hints | 1398034258 | 400000 |
| extension | record | 1145389892 | 400000 |
| extension | pairing-decoders | 1145389892 | 400000 |
| extension | events | 1145389892 | 400000 |
| extension | trust | 1398034258 | 40000 |
| extension | last-acknowledgement | 1346455890 | 6000 |
| extension | pairing | 1346455890 | 6000 |
| extension | wasm | 1346455890 | 4000 |
| crypto core | changed_exchanges | 0x56454c455301 | 406000 |
| phone | delivery | 1145392214 | 400000 |
| phone | jni | 1346455890 | 6000 |
| phone | pairing-decoders | 1346455890 | 400000 |
| phone | pairing | 1346455890 | 40000 |
| phone | record | 1397052243 | 400000 |
| phone | engine | 1397052243 | 40000 |
| phone | preauth | 1397052243 | 400000 |
| phone | fragments | 1179795783 | 400000 |

## Computer host

`smoke --target <target> --seed <seed> --execs 1000000`, built with `--release` from
`native-bridge/host/fuzz`, on the checked-in seed corpus. The driver is a seeded mutator, neither
libFuzzer nor coverage guided.

| Target | Seed | Inputs run | Behaviour signatures | Findings |
| --- | --- | --- | --- | --- |
| strict_envelope | 24001 | 1000000 | 3 | 0 |
| fragment_stream | 24002 | 1000000 | 21923 | 0 |
| core_sequence | 24003 | 1000000 | 4408 | 0 |
