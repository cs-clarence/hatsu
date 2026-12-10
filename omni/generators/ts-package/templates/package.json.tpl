{
    "name": "{{ vars.full_package_name }}",
    "type": "module",
    "description": "{{ inputs.package_description }}",
    "version": "{{ inputs.package_version }}",
    {% if not inputs.published %}
    "private": true,
    {% endif %}
    "license": "{{ inputs.package_license }}",
    {% if inputs.published %}
    "files": [
        {% if inputs.package_type == 'script' and not inputs.script_can_be_used_as_lib %}
        "dist/cli.mjs"
        {% else %}
        "dist"
        {% endif %}
    ],
    "repository": {
        "type": "git",
        "url": "git+{{ vars.repository_url }}.git",
        "directory": "{{ vars.generated_dir }}"
    },
    "homepage": "{{ vars.repository_url }}#readme",
    "bugs": {
        "url": "{{ vars.repository_url }}/issues"
    },
    {% endif %}
    "scripts": {
        {% if inputs.package_type != 'e2e-tests' and inputs.package_type != 'service-tests' %}
        "build": "vite build",
        {% endif %}
        "check:types": "tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.node.json"
        {% if inputs.unit_test | default(value=false) %}
        , "test:unit": "vitest run --config vitest.config.unit.ts"
        {% endif %}
        {% if inputs.integration_test | default(value=false) %}
        , "test:integration": "vitest run --config vitest.config.integration.ts"
        {% endif %}
        {% if inputs.package_type == 'service-tests' %}
        , "test:service": "vitest run --config vitest.config.service.ts"
        {% elif inputs.package_type == 'e2e-tests' %}
        , "test:e2e": "vitest run --config vitest.config.e2e.ts"
        {% endif %}
    },
    {% if inputs.package_type == 'script' %}
    "bin": {
        "{% if inputs.bin_name %}{{ inputs.bin_name }}{% else %}{{ inputs.package_name }}{% endif %}": "./dist/cli.mjs"
    },
    {% endif %}
    {% if inputs.package_type == 'lib' or (inputs.package_type == 'script' and inputs.script_can_be_used_as_lib) %}
    "exports": {
        ".": {
            "development": "./src/index.ts",
            "types": "./dist/index.d.ts",
            "import": "./dist/index.mjs"
        }
    },
    {% endif %}
    {% if inputs.published %}
    "publishConfig": {
        "access": "{{ inputs.publish_access }}"
    },
    {% endif %}
    "dependencies": {
        {% if inputs.package_type == "script" %}
        "commander": "catalog:",
        "@commander-js/extra-typings": "catalog:"
        {% endif %}
    },
    "devDependencies": {
        "@{{ vars.scope_name }}/tsconfig": "workspace:^",
        "@{{ vars.scope_name }}/vite-config": "workspace:^",
        "@{{ vars.scope_name }}/vitest-config": "workspace:^",
        "@types/node": "catalog:",
        "vite": "catalog:",
        "vitest": "catalog:",
        "typescript": "catalog:"
    }
}
