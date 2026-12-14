# @patrolworks/contract

The external extension interface. The manifest is the integration; the extension's native API is the product.

- **Manifest (closed):** `{ schema: 1, name, version, offers, uses }`. `offers` declares `{kind, name, version}`;
  `uses` declares `{kind, name, version, cardinality: one | many, optional}` and names a **kind**, never an extension:
  an extension id in `kind` or `name` is refused, as is an unknown kind, an unknown key, a foreign schema, a bad
  semantic version and a duplicate offer/use.
- **Negotiation:** explicit selection or a typed refusal. A single candidate is never selected automatically; an
  optional use with no selection is absent even when candidates exist; several selections for `one`, a duplicate
  target, a selected extension that does not offer the use, and an incompatible major (naming both versions) are
  refused.
- **Digest:** the manifest digest is SHA-256 over the canonical manifest text (object keys sorted recursively, no
  whitespace); the vector test fixes the rule.
- **Endpoints:** the hub writes the resolved endpoints as `{ version: 1, endpoints: [...] }` atomically at `0600`
  (one `wx` temp and a rename, cleanup on failure); a consumer reads it with the ancestors proven and one
  `O_NOFOLLOW` open whose `fstat` proves the regular `0600` file on the same descriptor. A URL carries no embedded
  credentials.
