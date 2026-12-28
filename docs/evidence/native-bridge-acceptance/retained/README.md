# Retained direct EOF records

The four direct-launch diagnostics of the earlier implementation work, published from their private archives. Each is a
launch of the host without Chrome and without a phone: it shows the exit code and the last output on end of input, and
nothing about a Chrome-owned two-link lifecycle. The driver of that time wrote each as `BLOCKED` and never `PASS`.

| Platform | Archive | SHA-256 of the archive | Source revision |
|---|---|---|---|
| Windows | `lf485c919-direct-eof-cases-results.zip` | `7d1334d170a5fb4ccfd81bd33b3ef8c5d284a188a8cc252d5f9688fc93d793c5` | `485c91942bbba3ecce5357bcda693312729bb38e` |
| macOS | `direct-eof-2bfdd91-evidence-v2.tgz` | `a279242fa77db350956157d9145bfd4cc337da14c50336f55d29f7af605492a9` | `2bfdd91a79380f8835eb62145688a5dc347db8d8` |

Redaction: in each `run.json` the operator's login name and the signer's address were replaced by `<user>` and
`<signer>`. The driver of that time also recorded unsalted SHA-256 hashes of the login name (`account`) and of the adapter
identity (`adapter`), from which those values can be guessed; they are replaced by `<removed>`. The captures are unchanged. `ORIGINAL-SHA256SUMS` is the catalog of the run as it was made, `SHA256SUMS`
lists the published files. The Windows `review.json` is the separate byte check of the captures; the macOS archive holds
no review file. The archives also hold build logs, the anchor and the binary, which are not published.

| Record | SHA-256 of the original `run.json` |
|---|---|
| `windows/direct-eof-clean` | `34b53c652039ee21f67e487bb45caad3376f1d5eb0f80a7905942b9bfbcc34d5` |
| `windows/direct-eof-truncated` | `691632db1da48e276d87452db8b43a8ddc89a176d1302955c3843307fdd4eb58` |
| `macos/direct-eof-clean` | `4f98e1757a7065c4c25e70337a31be0e7cb52f5168486db7147c9964d8ade82b` |
| `macos/direct-eof-truncated` | `1db72fd3aa0a9307cd069f11cec4387a2e7506705a2e7ac7b9eddb26672ae82a` |
