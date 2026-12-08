{
    "extends": ["@{{ vars.scope_name }}/tsconfig/node.json"],
    "include": [
        "vite.config.ts"
        {% if inputs.unit_test %}
        , "vitest.config.unit.ts"
        {% endif %}
        {% if inputs.integration_test %}
        , "vitest.config.integration.ts"
        {% endif %}
        {% if inputs.package_type == 'e2e-tests' %}
        , "vitest.config.e2e.ts"
        {% endif %}
        {% if inputs.package_type == 'service-tests' %}
        , "vitest.config.service.ts"
        {% endif %}
    ]
}
