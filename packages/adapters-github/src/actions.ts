export const ACTION_PINS = {
    checkout: "actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09",
    setupBun: "oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6",
    setupNode: "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020",
    uploadArtifact: "actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02",
    downloadArtifact: "actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093",
    githubScript: "actions/github-script@ed597411d8f924073f98dfc5c65a23a2325f34cd",
    dockerLogin: "docker/login-action@8aa5831fb8d48d8f76594c7ddde61ae58019f550",
    setupBuildx: "docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069",
} as const;
