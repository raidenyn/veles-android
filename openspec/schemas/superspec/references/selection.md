# Reviewer selection

Read this reference for value and cell parsing and the model and effort form. The reviewer rule (`reviewer.md`) owns the order and cap.

## The owner's value

A value is a cell only when it has all three parts: instance, model id and effort, split at the first `/` and the last `#`. Otherwise it is a model id, alias or family name with an optional effort. A two-part value splits at its first `/` into instance and model id, routed as a cell at the session's effort.

The model and effort are passed as the owner gave them: a family or alias under the name the environment knows it by, an effort as given; without one the child runs at the session's effort where the environment exposes it, else without an effort flag. A model the environment cannot start fails the round with reason `cannot start`.

## Variants

When the environment accepts `#<variant>`, a call it rejects for a missing variant is rerun at once on the same model without `#<effort>`; that rerun is not the round's retry. List it once per review as `Reviewer for <step>: <model> has no variant <effort>; ran without it`; later rounds and that review's retry start without `#<effort>`.
