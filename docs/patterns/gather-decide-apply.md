# Gather, decide, apply

> **Keeping this up to date:** Update this file and [`README.md`](README.md) in the same PR when the pattern changes.

- **Problem:** Orchestration code that both reads external state and enforces policy is hard to test and easy to weaken.
- **Approach:** Split every capability into three parts. An adapter **gathers** facts (tags, registry state, commit checks, file versions); a pure core function **decides** (plan, problem list, tag moves); an adapter **applies** the decision (push, publish, comment). Adapters never decide; the core never does I/O.
- **Examples:** [Core model](../design/core-model.md) and [lifecycle](../architecture.md#3-release-lifecycle). `packages/core` holds the pure decisions; adapters land with M3, mirroring Launchpad's `release-core.ts` / `release-publish.ts` split.
