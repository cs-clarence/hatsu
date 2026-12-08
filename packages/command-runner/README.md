# @hatsu-js/command-runner

Node implementation of the `CommandRunner` port. Runs argv arrays without a shell, captures
stdout/stderr, and returns a structured exit code. Adapters inject it; tests use fakes.

```ts
const runner = new NodeCommandRunner();
const result = await runner.run(["git", "rev-parse", "HEAD"], { cwd: repo });
```
