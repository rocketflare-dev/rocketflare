# `@rocketflare/kit-testkit/conformance/platform/converter`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/converter.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for the document converter (`Platform.converter`, a `DocumentConverter`).

**Constants:** [`describeConverter`](#describeconverter)

**Interfaces:** [`ConverterImplementation`](#converterimplementation) · [`ConverterInstance`](#converterinstance)

## ConverterImplementation

interface.

What a runtime hands the converter suite.

```ts
interface ConverterImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `create(): ConverterInstance`
- `document(contentType: string, text: string): Blob` — A readable document of `contentType` holding the given text.

## ConverterInstance

interface.

A fresh converter, and how the suite steers what the next conversion meets.

```ts
interface ConverterInstance
```

- `readonly converter: DocumentConverter`
  - `readonly contentTypes: ReadonlySet<string>`
  - `convert(document: MarkdownDocumentInput): Promise<MarkdownConversion>`
- `refuse(reason: string): void` — The next conversions answer `format: 'error'` with `reason`, as for a corrupt file.
- `fail(error: Error): void` — The next conversions reject with `error`, as the converter's outage does.

## describeConverter

const.

```ts
const describeConverter = conformance(…)
```
