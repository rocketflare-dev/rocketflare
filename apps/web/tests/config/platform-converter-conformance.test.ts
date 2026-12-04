/**
 * The converter conformance suite (`@testkit/conformance/platform/converter`) over the kit's two
 * implementations: the Cloudflare one — `platform.converter` as the app builds it over the Workers
 * AI binding fake's `toMarkdown` — and the in-memory converter the test kit hands tests
 * (`RecordingConverter`). Both fakes read any bytes as text, so a document is its text typed as
 * the content type.
 */

import type { DocumentConverter } from '@rocketflare/kit-core/platform/types'
import { RecordingConverter } from '@rocketflare/kit-core/testing/internal/models'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { RecordingAi } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestEnv, stubs } from '@rocketflare/kit-testkit/fixtures/bindings'
import {
  type ConverterImplementation,
  describeConverter,
} from '@testkit/conformance/platform/converter'
import { loadConfig } from '@/config'

const document = (contentType: string, text: string) => new Blob([text], { type: contentType })

const cloudflare: ConverterImplementation = {
  name: 'Cloudflare Workers AI toMarkdown',
  create() {
    const env = createTestEnv({ AI: new RecordingAi() as unknown as Ai })
    const binding = stubs(env).ai as RecordingAi
    return {
      converter: cloudflarePlatform(env, loadConfig(env)).converter as DocumentConverter,
      refuse: reason => {
        binding.convert = async doc => ({
          id: crypto.randomUUID(),
          name: doc.name,
          mimeType: doc.blob.type,
          format: 'error',
          error: reason,
        })
      },
      fail: error => {
        binding.convert = async () => {
          throw error
        }
      },
    }
  },
  document,
}

const memory: ConverterImplementation = {
  name: 'in-memory converter',
  create() {
    const converter = new RecordingConverter()
    return {
      converter,
      refuse: reason => {
        converter.answer = async doc => ({
          name: doc.name,
          mimeType: doc.blob.type,
          format: 'error',
          error: reason,
        })
      },
      fail: error => {
        converter.answer = async () => {
          throw error
        }
      },
    }
  },
  document,
}

describeConverter(cloudflare)
describeConverter(memory)
