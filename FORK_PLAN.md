# samlify fork plan

Fork of [`tngan/samlify`](https://github.com/tngan/samlify) at `v2.15.1`, modernized to a
typed, ESM-native library. This file is the durable record of the plan and its decisions.

- **Fork remote (origin):** `https://github.com/dachachacha/samlify.git`
- **Upstream remote:** `https://github.com/tngan/samlify.git`
- **Working branch:** `modernize` (off tag `v2.15.1`, commit `be4a2cd`)
- **Target package:** `@dachachacha/samlify` (name TBD — placeholder until publish)

## Goals

1. ESM-only distribution (no dual build — samlify has global singletons and dual packages
   reintroduce the module-state hazard seen in issue #184 of the monorepo).
2. Real TypeScript types under `strict` (upstream is typed but `strictNullChecks`-only).
3. Modern, security-current dependencies (`xml-crypto@^6`, `@xmldom/xmldom@^0.9`,
   `@authenio/xml-encryption@^6`) — already inherited from upstream `v2.15.1`.
4. Carry the org's genuine fixes/features as clean, separately-committed changes.
5. Track upstream's (sparse) future fixes via an automated watch.

## Design contract (locked)

| # | Decision | Value |
|---|---|---|
| D1 | Package identity | `@<org>/samlify`, publish as `3.0.0` (semver-major signals "ESM-only, not a drop-in for 2.x") |
| D2 | Module format | ESM-only: `"type": "module"`, `exports` map |
| D3 | Compiler | `module: NodeNext`, `moduleResolution: NodeNext`, `target: ES2022`, `declaration: true` |
| D4 | Node floor | `>= 20` |
| D5 | Library surface | Keep the **full** library (SP, simplesign, logout, SLO). No trimming; the app trims by not importing. |
| D6 | App-only code | `SamlUser` and `errors` stay in the monorepo app, not here |
| D7 | `wantAuthnRequestsSigned` / `authnRequestsSigned` defaults | Keep upstream `false` (compatibility). The app sets `true` explicitly. |

## Phases

### Phase 0 — Bootstrap (done)

- Fork created, `upstream` remote added.
- `modernize` branch cut from `v2.15.1` (`be4a2cd`).

### Phase 1 — ESM conversion (mechanical, zero behavior change)

Only import-specifier and config changes; no logic changes. Auditable via
`git diff upstream/v2.15.1`.

1. Add `.js` to all relative import specifiers (`from './x'` → `from './x.js'`).
   Upstream 2.15.1 has 116 such specifiers (93 value + 23 type imports).
2. Add `node:` prefix to bare Node builtin imports (`fs`, `crypto`, `url`).
3. `tsconfig.json`: `target: ES2022`, `module: NodeNext`, `moduleResolution: NodeNext`,
   `lib: [ES2022]`; keep `declaration`/`declarationDir`/`outDir`/`strictNullChecks`.
4. `package.json`: `"type": "module"`, `exports` map, `engines: { node: ">=20" }`.
5. Verify: `tsc` emits ESM to `build/` + types; smoke-test an import.

Conversion hazards verified clean upstream: no `require()`, no `module.exports`, no
`__dirname`/`__filename`, no dynamic `import()`, no JSON imports.

### Phase 2 — Typing polish

- `strict: true` (from `strictNullChecks` only) and fix fallout.
- Introduce a `LoginUser` interface (`{ nameId, sessionId, sessionNotOnOrAfter, attributes }`)
  to replace `any` in user-typed paths (and decouple from the app's `SamlUser`).

### Phase 3 — Port genuine fixes (re-expressed against 2.15.1)

Upstream rewrote `flow.ts`/`libsaml.ts`/added `template.ts`, so each fix is re-implemented
as *intent*, not re-applied as a 2.8.11 diff.

| # | Fix (intent) | Status in 2.15.1 | Action |
|---|---|---|---|
| F1 | IdP-initiated unsolicited response generation (`createUnsolicitedLoginResponse`, `base64UnsolicitedLoginResponse`) | SP-side `allowUnsolicitedResponse` exists; IdP-side generation absent | Port as feature, typed against `LoginUser` |
| F2 | Populate `AuthnStatement` (SessionIndex/SessionNotOnOrAfter/AuthnContextClassRef) | `SessionIndex` handled; `AuthnStatement` still `''` in places | Reconcile against `template.ts`; port missing parts |
| F3 | SP-initiated `createLoginRequest` on `Entity` | Absent | Port additively |
| F4 | Non-deflated `inflateString` | verify `utility.ts` | Port if absent (upstream candidate) |
| F5 | `this.convertToString` binding bug | verify | Port if present (upstream candidate) |
| F6 | Zip-bomb limits (`MAX_SAML_MESSAGE_SIZE`, `MAX_DECOMPRESSED_SIZE`) | verify `flow.ts` | Port (upstream candidate) |
| F7 | Typed errors (`SamlError` hierarchy) | Absent (string rejections) | Port generic subset; leave `ReplayError` app-side |
| F8 | `wantAuthnRequestsSigned` default `true` | upstream `false` | **Skip** — see D7 |
| F9 | SLO removal from metadata | upstream keeps SLO | **Skip** — app configures `singleLogoutService: []` |
| F10 | `signatureAlgorithm` → `requestSignatureAlgorithm` mapping | verify `entity-idp.ts` | Port if still relevant |

Already upstream (skip): `getKeyInfo` → `{getKeyInfo,getKey}`, vendored `camelCase`.

### Phase 4 — App-side decoupling (monorepo, separate PR)

1. Move `SamlUser.ts` and `errors.ts` into the app.
2. Add `services/saml/adapter.ts` (structured logging + typed-error mapping boundary).
3. Replace `../samlify/src/*.js` imports with `@<org>/samlify`.
4. Backend `package.json`: drop hoisted samlify deps; bump `xml-crypto@^3.0.1` → `^6.4.0`.
5. Delete vendored `samlify/` and `samlify-validate-with-xmllint/`.

### Phase 5 — Tests

- Port upstream vitest suite (at minimum the security-relevant cases).
- Add the XSW forged-response regression (reject `wrappedResponse`).
- Add a test per ported feature (F1, F4, F6).

### Phase 6 — CI + publish + upstream tracking

- CI: `eslint`, `tsc --noEmit`, `vitest`, `npm run build`.
- Publish `@<org>/samlify@3.0.0` with npm provenance.
- Upstream-tracking workflow: scheduled diff of `tngan/samlify` tags → "review upstream" issue.

## Open decisions

- Final npm package name / scope (placeholder `@dachachacha/samlify`).
- Commit authorship for the fork (currently `dachachacha@users.noreply.github.com`).
