import { describe, expect, it } from "vitest";
import { canonicalJson, sha256Canonical } from "./canonical.ts";

describe("canonicalJson", () => {
    it("sorts object keys recursively", () => {
        expect(canonicalJson({ b: 2, a: 1, nested: { d: 4, c: 3 } })).toBe(
            '{"a":1,"b":2,"nested":{"c":3,"d":4}}',
        );
    });

    it("preserves array order", () => {
        expect(canonicalJson({ values: [3, 1, 2] })).toBe('{"values":[3,1,2]}');
    });

    it("omits undefined object values and rejects undefined array entries", () => {
        expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
        expect(() => canonicalJson([undefined])).toThrow();
    });

    it("escapes strings like JSON", () => {
        expect(canonicalJson({ quote: 'a"b', newline: "a\nb" })).toBe(
            '{"newline":"a\\nb","quote":"a\\"b"}',
        );
    });

    it("is deterministic", () => {
        expect(sha256Canonical({ b: 1, a: 2 })).toBe(sha256Canonical({ a: 2, b: 1 }));
        expect(sha256Canonical({ a: 1 })).toMatch(/^sha256-[0-9a-f]{64}$/);
    });
});
