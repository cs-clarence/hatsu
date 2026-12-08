// Adapted from launchpad-kit/launchpad (Apache-2.0).
import { defineProject } from "vitest/config";

export default defineProject({
    test: { include: ["src/**/*.component.spec.tsx"] },
});
