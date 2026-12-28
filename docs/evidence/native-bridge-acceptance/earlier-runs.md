# Runs before the frozen commit

Trial runs (tasks.md 5.1), among them the runs on the superseded frozen commit `43c15478` (see `source`). They were made while the test tooling was still
changing, so they prove no matrix row. Their records stay private; this list keeps each one, with the SHA-256 of its
`run.json`. `source` is the commit that the run's record names (empty: none was recorded).

| Group | Run | Case | Recorded (UTC) | Status | source | SHA-256 of run.json | First failed or blocked action |
|---|---|---|---|---|---|---|---|
| trial | `macos/m1-direct-eof-clean` | `macos.none.direct-eof-clean` | 2026-12-28T04:10:26 | MEASURED | e0482066 | `3076a3818350f374b3d14aac70b80b588ed49ce61742d929a8377fff28019aaa` |  |
| trial | `macos/m1-direct-eof-truncated` | `macos.none.direct-eof-truncated` | 2026-12-28T04:10:34 | MEASURED | e0482066 | `9bd87a41a188e7a401e462eb5f9bbe66c48ac546a20c7667f9d3b18688264148` |  |
| trial | `macos/m1-ready-hygiene` | `macos.none.ready-hygiene` | 2026-12-28T04:11:07 | MEASURED | e0482066 | `a62d2cdd0f8b32c30784a45a90a3591435ff2df13145d5656c369066c82c0574` |  |
| trial | `macos/m1-scanning-hygiene` | `macos.A.scanning-hygiene` | 2026-12-28T04:12:14 | BLOCKED | e0482066 | `d1717439da329a4139e7b96bee5573e6a53a04d77d1b67d3da3914d504761a07` | observe_device_found: control unrelated_advertiser_not_reported: the unrelated advertiser was not fo |
| trial | `macos/m1-teardown-hygiene` | `macos.AB.teardown-hygiene` | 2026-12-28T04:15:05 | MEASURED | e0482066 | `6c0995412d62cb9a15c144b1802fa746a55f25add7befc9d84dc522c2b10f326` |  |
| trial | `macos/m1-transfer-boundaries` | `macos.AB.transfer-boundaries` | 2026-12-28T04:13:54 | MEASURED | e0482066 | `0d1068258f1e3184f92d00594ca2ae1af666c98dbaabed1f608067fe553f2b8e` |  |
| trial | `macos/m2-lifecycle-port-disconnect` | `macos.AB.lifecycle-port-disconnect` | 2026-12-28T04:23:04 | MEASURED | b65c882a | `062fc1fdd3def39eab1afa948a6e8bd2e309efe3142385a409bcd6c404062773` |  |
| trial | `macos/m2-ready-hygiene` | `macos.none.ready-hygiene` | 2026-12-28T04:17:54 | MEASURED | b65c882a | `979161a1c17fa5cf33d878e7ed1e8e9427e11a9ab846110a4835918da6ebdb13` |  |
| trial | `macos/m2-scanning-hygiene` | `macos.A.scanning-hygiene` | 2026-12-28T04:19:16 | MEASURED | b65c882a | `13bcb86fa5e0cb9a09c11bc4319871f7b1752d6268f837cad61613be8fa43fa6` |  |
| trial | `macos/m2-transfer-boundaries` | `macos.AB.transfer-boundaries` | 2026-12-28T04:21:28 | MEASURED | b65c882a | `618c9d35ee7a530c82d8fb8148848d14b3d52308666f6b712874c015ae9a5760` |  |
| trial | `macos/m3-lifecycle-explicit-shutdown-chrome-direct` | `macos.AB.lifecycle-explicit-shutdown` | 2026-12-28T04:33:48 | BLOCKED | b65c882a | `0ffba2a22e05dc322a0816941bae18c02c261e6477ac1bd1887cc00433bc5809` | observe_link_release: fixture telemetry belongs to a different (stale) run id |
| trial | `macos/m3-lifecycle-pipe-closure-chrome-direct` | `macos.AB.lifecycle-pipe-closure` | 2026-12-28T04:31:05 | MEASURED | b65c882a | `fdc6ad9bdfd8c0a5b4024b0534abf4d54810155e833bd7dad00dfd3436070e2e` |  |
| trial | `macos/m3-lifecycle-pipe-closure-relay` | `macos.AB.lifecycle-pipe-closure` | 2026-12-28T04:32:33 | MEASURED | b65c882a | `64dffdcf8df0ee07978219e138c844b9d0910fac3b044c8da4e1c9effb7f3d00` |  |
| trial | `macos/m3-lifecycle-port-disconnect-relay` | `macos.AB.lifecycle-port-disconnect` | 2026-12-28T04:26:47 | MEASURED | b65c882a | `aabf6f162e9345c98f2b95f862dffce855df3cf6d419a604a925d7b9518dfe69` |  |
| trial | `macos/m3-lifecycle-tab-close-chrome-direct` | `macos.AB.lifecycle-tab-close` | 2026-12-28T04:28:17 | MEASURED | b65c882a | `7fffc86bcad805f1b39c62bf825c0a57c0bbab0bd389c068fab006b069a36ba2` |  |
| trial | `macos/m3-lifecycle-tab-close-relay` | `macos.AB.lifecycle-tab-close` | 2026-12-28T04:29:44 | MEASURED | b65c882a | `1db94d2e339e0d8dcb286ac15c1884193b6253cc584a2560b632933040d8c2fa` |  |
| trial | `macos/m3-teardown-hygiene-chrome-direct` | `macos.AB.teardown-hygiene` | 2026-12-28T04:25:12 | MEASURED | b65c882a | `8682eefc388365f268460ec70d8e9f5a36e7c7189c926160d1634bd3011d3cd1` |  |
| trial | `macos/m4-error-radio-off` | `macos.A.error-radio-off` | 2026-12-28T04:36:41 | MEASURED | b65c882a | `16c8cdcf69479c4d0a42326d41477a30257cf031746e9a8be214c0c1dc12fda7` |  |
| trial | `macos/m4-per-phone-failure` | `macos.AB.per-phone-failure` | 2026-12-28T04:34:32 | BLOCKED | b65c882a | `8fd0773bb8be157066b44658a37d51bae44ead5c4cf946a33b891d2f1e9ac6c4` | connect_phone_A: slot A: fixture ready file absent (the controller starts the fixture; this driver d |
| trial | `macos/m5-expl` | `macos.AB.lifecycle-explicit-shutdown` | 2026-12-28T04:40:40 | MEASURED | b65c882a | `446efd6f4c098f1d515c8ab9ffe6492bd41147606bd19891ff0df2ef5131aecf` |  |
| trial | `macos/m5-perph` | `macos.AB.per-phone-failure` | 2026-12-28T04:39:00 | MEASURED | b65c882a | `9e97aa178d0dca4c90c45fa6b4aac6e6a4d5e64700f2518fd184e95678416035` |  |
| trial | `windows/t2-expl` | `windows.AB.lifecycle-explicit-shutdown` | 2026-12-28T03:41:53 | BLOCKED |  | `7ec9f033a7dfe7f64804ada9c77dd71d88f3f327e1e624af7a0aa009570bb89e` |  |
| trial | `windows/t2-perph` | `windows.AB.per-phone-failure` | 2026-12-28T03:42:12 | BLOCKED |  | `24b4e2a9394a654866a3ba4ca95ea58701eae0bf5e8c0543031b0027ae83dad0` |  |
| trial | `windows/t2-radio` | `windows.A.error-radio-off` | 2026-12-28T03:42:30 | BLOCKED |  | `e813c62222b972a3f27a28eae09f1cd64e229ed02dc7ed168e74a5ed868a95a6` |  |
| trial | `windows/t2-scan` | `windows.A.scanning-hygiene` | 2026-12-28T03:41:35 | BLOCKED |  | `657963d5511b83ce9921015dbce1ac19370399f7276407918b07033cbf66cc7d` |  |
| trial | `windows/t3-expl` | `windows.AB.lifecycle-explicit-shutdown` | 2026-12-28T03:44:19 | MEASURED | b36d8b85 | `e5a233d878e4a2e12f821d1c342308f6713b79d7858f0e70544626b26c0f0455` |  |
| trial | `windows/t3-perph` | `windows.AB.per-phone-failure` | 2026-12-28T03:45:10 | BLOCKED | b36d8b85 | `81a2159486d3505bc22e0b737ecfea1752c3215c8bc30a48fb2f2e2a1136011b` | observe_pending_cancellation: pending-request cancellation was not exercised: every armed request fi |
| trial | `windows/t3-radio` | `windows.A.error-radio-off` | 2026-12-28T03:46:08 | MEASURED | b36d8b85 | `20231413f6e453e69523d2dc996e288552322d3d13b97a0f46484f58c7f54988` |  |
| trial | `windows/t3-scan` | `windows.A.scanning-hygiene` | 2026-12-28T03:43:22 | MEASURED | b36d8b85 | `717c118a39fc79aa97969d3a31bb6bf399aa18089ed6db231eeadca1ead6a549` |  |
| trial | `windows/t4-perph` | `windows.AB.per-phone-failure` | 2026-12-28T03:47:21 | BLOCKED | b36d8b85 | `674ed004b078e7276b9ab9024efba549c958781aee50baa010d1adbe8f3ecddc` | observe_pending_cancellation: pending-request cancellation was not exercised: every armed request fi |
| trial | `windows/t5-perph` | `windows.AB.per-phone-failure` | 2026-12-28T03:49:04 | BLOCKED | 5fafd3b5 | `3a1946981cdb75aecec900a8236c110d06f90253172a0fd86785a737b6d29610` | observe_pending_cancellation: pending-request cancellation was not exercised: every armed request fi |
| trial | `windows/t6-perph` | `windows.AB.per-phone-failure` | 2026-12-28T04:00:25 | MEASURED | eb50f861 | `7547d27f4755995cc2c5539706c2b5a00b536e3d1f17e67cc2698d61ccd2261b` |  |
| trial | `windows/t7-error-service-denial-chrome-direct` | `windows.A.error-service-denial` | 2026-12-28T04:07:23 | MEASURED | eb50f861 | `634a5af84e8941766e0ed76dd60eca7a2db49f530f5922e19d4bf61d4454703b` |  |
| trial | `windows/t7-lifecycle-pipe-closure-relay` | `windows.AB.lifecycle-pipe-closure` | 2026-12-28T04:06:31 | MEASURED | eb50f861 | `ce06cee34286231b96451e0fbe4837ff684eb3c24cbe3b37a3ea4186bafb6354` |  |
| trial | `windows/t7-lifecycle-port-disconnect-chrome-direct` | `windows.AB.lifecycle-port-disconnect` | 2026-12-28T04:03:41 | MEASURED | eb50f861 | `0c3486a825f89eb4b3c8b590bbee3e9bcd55ee3037bd05393ad05d9caff165b4` |  |
| trial | `windows/t7-lifecycle-port-disconnect-relay` | `windows.AB.lifecycle-port-disconnect` | 2026-12-28T04:04:42 | MEASURED | eb50f861 | `53d6097371a890c09c731042bd30afc3a1e36a382a8b4a9fd4d2c0cbee047c98` |  |
| trial | `windows/t7-lifecycle-tab-close-chrome-direct` | `windows.AB.lifecycle-tab-close` | 2026-12-28T04:05:36 | MEASURED | eb50f861 | `852402f6b0efe68fd80025a4e12fa0922a26b4fde479f461b2e66c216d7b3f42` |  |
| trial | `windows/t7-teardown-hygiene-chrome-direct` | `windows.AB.teardown-hygiene` | 2026-12-28T04:02:43 | MEASURED | eb50f861 | `64e49091e9fc0b4e8e9cd3eaa1dc72f44dfd87361719bf7fae5cc0dfeac1a115` |  |
| trial | `windows/t7-transfer-boundaries-chrome-direct` | `windows.AB.transfer-boundaries` | 2026-12-28T04:01:49 | MEASURED | eb50f861 | `b6567af9433eeaa120e946f118c1c85d6d400a1c843fdf8ba7fca49cd3792c3c` |  |
| trial | `windows/t8-bound` | `windows.AB.transfer-boundaries` | 2026-12-28T04:09:25 | MEASURED | e0482066 | `3f60c37aee234cfd0088f582d7d6d018991ff9982e8fa71994a98c869118b3c6` |  |
| trial | `windows/w-bound-1` | `windows.AB.transfer-boundaries` | 2026-12-28T03:21:08 | FAIL | 43c15478 | `915331d1e06d660474c3d12275e394eebf2098974c42d191e71adc0f840d83c3` | send_boundary_sizes: phone A (4096): 1 new record(s) here and 1 elsewhere; exactly one expected |
| trial | `windows/w-bound-2` | `windows.AB.transfer-boundaries` | 2026-12-28T03:23:48 | BLOCKED | 43c15478 | `dc7f71a94763138a80e864408413cab525eb31cc6b1c03992735468554ebbb47` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-denial-1` | `windows.A.error-service-denial` | 2026-12-28T03:31:20 | BLOCKED | 43c15478 | `19ac2bcd454cc53a97ac35bdac5dd0150f7f020fcd35b717068f5279a2ebe031` | synthetic_service_denial: fixture telemetry is not a RUNNING server document with records and states |
| trial | `windows/w-denial-2` | `windows.A.error-service-denial` | 2026-12-28T03:32:48 | BLOCKED | 43c15478 | `7c0485b615e4b65c91a4011ac181dd02d865eeff0ce745dc60a80e10f73b28c2` | synthetic_service_denial: fixture telemetry unreadable (rc 1, No such file) |
| trial | `windows/w-denial-3` | `windows.A.error-service-denial` | 2026-12-28T03:36:49 | BLOCKED | 43c15478 | `c3aad1731b732882422392fa4e9a4f637a392151f91175bd95ef709bd3df4b88` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-eofc-1` | `windows.none.direct-eof-clean` | 2026-12-28T03:19:05 | MEASURED | 43c15478 | `1bb23515880b5abbba3f1cf0661557ceaefffcefdc3f1aa9c3da8de45881fd61` |  |
| trial | `windows/w-eoft-1` | `windows.none.direct-eof-truncated` | 2026-12-28T03:19:13 | MEASURED | 43c15478 | `4df43a128ab928feb7537f7cf27e00694a0409e12f137931f51cfc59b2337216` |  |
| trial | `windows/w-expl-1` | `windows.AB.lifecycle-explicit-shutdown` | 2026-12-28T03:29:36 | BLOCKED | 43c15478 | `2deb25af4fbdb2501b0a6ef393fd711e27fab7760818e80758ece04042ebf327` |  |
| trial | `windows/w-expl-2` | `windows.AB.lifecycle-explicit-shutdown` | 2026-12-28T03:33:46 | FAIL | 43c15478 | `21e82fa318c349f18040206dcbe85923c88a635ceedef8a7b6b51569b1aee400` | connect_phone_A: connect: 'error' code='connect_failed' stage='setup_timeout' |
| trial | `windows/w-expl-3` | `windows.AB.lifecycle-explicit-shutdown` | 2026-12-28T03:37:25 | BLOCKED | 43c15478 | `c8dfca1a6d1e96162d14602c08d5de1a6c9a54f09830387aa16bdd36b525ae07` |  |
| trial | `windows/w-perph-1` | `windows.AB.per-phone-failure` | 2026-12-28T03:30:23 | BLOCKED | 43c15478 | `c2690b678a933a234f463a5397dab1966761b8082a39f158e56a8ad53b511512` | observe_pending_cancellation: pending-request cancellation was not exercised: every armed request fi |
| trial | `windows/w-perph-2` | `windows.AB.per-phone-failure` | 2026-12-28T03:34:40 | BLOCKED | 43c15478 | `3880bab55d66176c5a8f01e8be29f4d2fae1686e0c161790ff76fa5d6e29e2d9` | connect_phone_A: no unclaimed device_found within the deadline |
| trial | `windows/w-perph-3` | `windows.AB.per-phone-failure` | 2026-12-28T03:38:18 | BLOCKED | 43c15478 | `bbb7c0794ae33f39670c46b972cb2731cf113f713d61c4704aa8ad889fcaca9b` | observe_pending_cancellation: pending-request cancellation was not exercised: every armed request fi |
| trial | `windows/w-pipe-d2` | `windows.AB.lifecycle-pipe-closure` | 2026-12-28T03:26:21 | BLOCKED | 43c15478 | `018e6af65207601e539927646982e87251ec780cd2dd31aaa911669b6fe96268` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-pipe-r2` | `windows.AB.lifecycle-pipe-closure` | 2026-12-28T03:29:05 | BLOCKED | 43c15478 | `cbdd1910b6d604d2ed4c401e0cd4ab911230da239aab5ef0839fd66f1a246dab` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-port-d1` | `windows.AB.lifecycle-port-disconnect` | 2026-12-28T03:22:14 | BLOCKED | 43c15478 | `c8d68adc0e023a279388447ee02572c6f859d82b283ca82a778a0346838f8995` | connect_phone_A: slot B: fixture ready file does not carry run id 'r7f1b1410' (stale or foreign fixt |
| trial | `windows/w-port-d2` | `windows.AB.lifecycle-port-disconnect` | 2026-12-28T03:24:49 | BLOCKED | 43c15478 | `2664a5e32509b26b85490850bbb9cb96c36f4068c2cce2474604f84c1d196d8f` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-port-r2` | `windows.AB.lifecycle-port-disconnect` | 2026-12-28T03:27:16 | BLOCKED | 43c15478 | `facd0f0f63a4be689a3b3a742274012b962179c14bbdb485fe024508e6dab8df` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-radio-1` | `windows.A.error-radio-off` | 2026-12-28T03:30:47 | BLOCKED | 43c15478 | `b0528bba6071d5410f44bd97cdbd227cd0b9a0ca60e0e5c775ea5689cda568c5` | connect_phone_A: fixture telemetry is not a RUNNING server document with records and states |
| trial | `windows/w-radio-2` | `windows.A.error-radio-off` | 2026-12-28T03:32:14 | BLOCKED | 43c15478 | `96658fb7ce271a6ce6c18a9576402f42df98bea2968834be9d6ecd9233c85fc4` | connect_phone_A: fixture telemetry unreadable (rc 1, No such file) |
| trial | `windows/w-radio-3` | `windows.A.error-radio-off` | 2026-12-28T03:35:53 | BLOCKED | 43c15478 | `4f3a4a0e7298a1e4f1c5dab14d51cad8c6865f36a9d873c627c90f6562920381` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-ready-1` | `windows.none.ready-hygiene` | 2026-12-28T03:19:30 | MEASURED | 43c15478 | `e922d4098b6da93482f3fd2d38773a11b82c7a1d6db5ae8c04c934d5b8040197` |  |
| trial | `windows/w-scan-1` | `windows.A.scanning-hygiene` | 2026-12-28T03:20:02 | BLOCKED | 43c15478 | `74c775a9c14f0fe4fba92deff89b8001f78a35296d3eee13ad4f24f04310b895` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-tab-d2` | `windows.AB.lifecycle-tab-close` | 2026-12-28T03:25:35 | BLOCKED | 43c15478 | `0af656b7dff8daa308c7de9829c8df3763385f1e077beffd113cbc1610edc01a` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-tab-r2` | `windows.AB.lifecycle-tab-close` | 2026-12-28T03:28:14 | BLOCKED | 43c15478 | `f3f4a50dd9b51e3dde31f1ee5856dd78a8bb850928de51a58bba55cb41810ca6` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |
| trial | `windows/w-tear-1` | `windows.AB.teardown-hygiene` | 2026-12-28T03:21:54 | BLOCKED | 43c15478 | `3dc92d28165c6569ef2719faa60468ba5c7a2ef55d8f5f77e8e4ee08eded18cb` | observe_hygiene: ['no_filesystem_write_outside_test_dirs', 'no_registry_write_outside_test_manifest' |

## Setup mistakes at the rerun commit

The audit monitor was not named in the rig configuration, one phone ran the wrong fixture, and the Mac's way to the
phones was not open. No product failure.

| Group | Run | Case | Recorded (UTC) | Status | source | SHA-256 of run.json | First failed or blocked action |
|---|---|---|---|---|---|---|---|
| rerun setup | `macos/ev7-A.scanning-hygiene-r1` | `macos.A.scanning-hygiene` | 2026-12-28T06:21:35 | BLOCKED | 7a20d3a3 | `d31b8c6f513f731a5f5cfe4f4ab39b6a510894ec136641b95704fb0d80fda7f6` | observe_device_found: slot A: fixture ready file absent (the controller starts the fixture; this dri |
| rerun setup | `windows/ev-A.error-service-denial-chrome-direct-r1` | `windows.A.error-service-denial` | 2026-12-28T06:19:02 | BLOCKED | 7a20d3a3 | `86d0ff0acce977652e2ec1a1c34176efef1f5fc549e0f35791e7e029e0fddf72` | synthetic_service_denial: fixture telemetry unreadable (rc 1, No such file) |
| rerun setup | `windows/ev-A.scanning-hygiene-chrome-direct-r1` | `windows.A.scanning-hygiene` | 2026-12-28T06:17:15 | BLOCKED | 7a20d3a3 | `8258d4e3abfa5615455b71f7d2d2ab6a6fd22ebee33145346e9b23dae2b96e16` | observe_hygiene: no_filesystem_write_outside_test_dirs: no independent monitor for file writes (need |
