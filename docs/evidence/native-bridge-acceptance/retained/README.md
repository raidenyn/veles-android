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

The SHA-256 of each original `run.json`, also in the two `review.json` files, is not published: a published file and
the digest of its original would confirm a guess of the removed values.
