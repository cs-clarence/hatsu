{% if inputs.package_type == 'lib' or inputs.package_type == 'script' or (inputs.package_type == 'app' and inputs.unit_test) -%}
export * from "./add";
{% endif %}
