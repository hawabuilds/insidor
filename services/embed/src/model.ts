/**
 * The models, loaded once: the words encoder and the picture encoder of space.ts's model, and the
 * second words model of E5_POST_SPACE, run on the CPU through ONNX Runtime, one call at a time.
 *
 * Its own file so that everything else in this service is tested against a stand-in `Encoder`
 * with no model, no download and no native code, and so that the repository's `pnpm check` can
 * typecheck and test this package without installing the model runtime (about 450 MB of native
 * binaries this package alone carries; see package.json). That is why the runtime is imported by
 * a computed name and typed by the narrow interface below rather than by its own declarations.
 *
 * ★ ONE INFERENCE AT A TIME. ONNX Runtime already spreads one call across every core; two calls
 * at once only fight over them and double the working memory. Requests queue on `serial` instead,
 * and the picture fetches — the slow part — run concurrently outside it (server.ts).
 *
 * ★ BOTH WORDS MODELS AT BOOT, NOT ON FIRST USE. Railway sizes the box on the resident memory once
 * loaded; a model loaded on the first request of the other space would show its memory only when
 * that request arrives — under load, in the middle of a fill — instead of in the boot log.
 *
 * What breaks if changed carelessly: the text is lower-cased and padded to TEXT_TOKENS because
 * that is how the model was trained; vectors made without it are a different space in all but
 * name. The pooled output is the model's own projection head — not the token states. The second
 * words model is the opposite on both counts, also as it was trained: "query: " before the text, no
 * lower-casing, padding only to the batch's longest, and the mean of the token states under the
 * attention mask (it has no projection head).
 */

import { MODEL_ID, TEXT_DTYPE, TEXT_TOKENS, VISION_DTYPE, WORDS_DTYPE, WORDS_MODEL_ID, WORDS_PREFIX, WORDS_TOKENS } from './space.ts';
import { unit } from './vectors.ts';

export interface Encoder {
  /** One unit vector per text, in order; null for a text the model could not read. */
  embedTexts(texts: readonly string[]): Promise<readonly (Float32Array | null)[]>;
  /** One unit vector for one encoded picture (JPEG, PNG, WebP, GIF's first frame), or null. */
  embedPicture(bytes: Uint8Array): Promise<Float32Array | null>;
  /** One unit vector per text from the second words model (E5_POST_SPACE's words), in order. */
  embedWords(texts: readonly string[]): Promise<readonly (Float32Array | null)[]>;
  /**
   * Load the character model (characters.ts) from a local ONNX file and return its namer: one picture's
   * probabilities over the model's classes, or null when the picture could not be read. Optional so the
   * stand-in encoders of the tests need not carry it; absent, /characters answers 503.
   */
  loadCharacters?(path: string): Promise<(bytes: Uint8Array) => Promise<Float32Array | null>>;
}

/* The slice of the runtime's surface used here. Typed locally on purpose (see the header). */
interface Tensor { readonly data: ArrayLike<number | bigint>; readonly dims: readonly number[] }
interface Runtime {
  env: { cacheDir: string; allowRemoteModels: boolean };
  AutoTokenizer: { from_pretrained(id: string): Promise<(texts: string[], o: object) => object> };
  AutoImageProcessor: { from_pretrained(id: string): Promise<(image: unknown) => Promise<object>> };
  SiglipTextModel: { from_pretrained(id: string, o: object): Promise<(inputs: object) => Promise<{ pooler_output: Tensor }>> };
  SiglipVisionModel: { from_pretrained(id: string, o: object): Promise<(inputs: object) => Promise<{ pooler_output: Tensor }>> };
  AutoModel: { from_pretrained(id: string, o: object): Promise<(inputs: object) => Promise<{ last_hidden_state: Tensor }>> };
  RawImage: { fromBlob(blob: Blob): Promise<unknown> };
}
/* The slice of ONNX Runtime's surface the character model uses (it ships with the runtime above). */
interface Ort {
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => unknown;
  InferenceSession: { create(path: string, o: object): Promise<{ run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>> }> };
}

function rows(t: Tensor): Float32Array[] {
  const [n = 0, width = 0] = t.dims;
  return Array.from({ length: n }, (_, i) => Float32Array.from(Array.prototype.slice.call(t.data, i * width, (i + 1) * width) as number[]));
}

/** The mean of each text's token states where the attention mask is 1. Exported for the tests. */
export function meanPool(states: Tensor, mask: Tensor): Float32Array[] {
  const [n = 0, length = 0, width = 0] = states.dims;
  return Array.from({ length: n }, (_, i) => {
    const v = new Float32Array(width);
    let count = 0;
    for (let j = 0; j < length; j += 1) {
      if (Number(mask.data[i * length + j]) === 0) continue;
      count += 1;
      const at = (i * length + j) * width;
      for (let k = 0; k < width; k += 1) v[k] = (v[k] ?? 0) + Number(states.data[at + k]);
    }
    return count === 0 ? v : v.map((x) => x / count);
  });
}

export interface LoadOptions {
  /** Where the model files are kept between boots (a Railway volume, so it is downloaded once). */
  readonly cacheDir: string;
  /** False: never reach the model host; the files must already be in `cacheDir`. */
  readonly allowDownload: boolean;
}

export async function loadEncoder(options: LoadOptions): Promise<Encoder> {
  const name = '@huggingface/transformers';
  const rt = (await import(name)) as Runtime;
  rt.env.cacheDir = options.cacheDir;
  rt.env.allowRemoteModels = options.allowDownload;
  const tokenizer = await rt.AutoTokenizer.from_pretrained(MODEL_ID);
  const processor = await rt.AutoImageProcessor.from_pretrained(MODEL_ID);
  /* ★ SigLIP's own words tower loads on its first use, not at boot (the owner, 2026-10-25: "remove
     SigLIP's words model … to save about $5 a month"). Since policy.v182 every post, label and name
     example is embedded with e5 words beside the SigLIP picture, so nothing live asks for the old post
     space and the tower never loads; a rollback to v181 asks for it, and it loads then, once, a few
     seconds late on that first request. */
  let textModel: Promise<(inputs: object) => Promise<{ pooler_output: Tensor }>> | null = null;
  const textTower = () => (textModel ??= rt.SiglipTextModel.from_pretrained(MODEL_ID, { dtype: TEXT_DTYPE }));
  const visionModel = await rt.SiglipVisionModel.from_pretrained(MODEL_ID, { dtype: VISION_DTYPE });
  const wordsTokenizer = await rt.AutoTokenizer.from_pretrained(WORDS_MODEL_ID);
  const wordsModel = await rt.AutoModel.from_pretrained(WORDS_MODEL_ID, { dtype: WORDS_DTYPE });

  let serial: Promise<unknown> = Promise.resolve();
  const one = <T>(work: () => Promise<T>): Promise<T> => {
    const next = serial.then(work, work);
    serial = next.catch(() => undefined);
    return next;
  };

  return {
    embedTexts: (texts) =>
      one(async () => {
        if (texts.length === 0) return [];
        const inputs = tokenizer(texts.map((t) => t.toLowerCase()), { padding: 'max_length', truncation: true, max_length: TEXT_TOKENS });
        const { pooler_output } = await (await textTower())(inputs);
        return rows(pooler_output).map(unit);
      }),
    embedWords: (texts) =>
      one(async () => {
        if (texts.length === 0) return [];
        const inputs = wordsTokenizer(texts.map((t) => WORDS_PREFIX + t), { padding: true, truncation: true, max_length: WORDS_TOKENS }) as { attention_mask: Tensor };
        const { last_hidden_state } = await wordsModel(inputs);
        return meanPool(last_hidden_state, inputs.attention_mask).map(unit);
      }),
    /* ★ THE CHARACTER MODEL READS THE SAME PIXELS AND WAITS IN THE SAME QUEUE. It is the live picture
       model fine-tuned (characters.ts), so its pixels are this processor's own, and one inference at a
       time across both keeps the cores and the memory as the header says. It never touches a vector. */
    loadCharacters: async (path) => {
      const ortName = 'onnxruntime-node';
      const ort = (await import(ortName)) as Ort;
      const session = await ort.InferenceSession.create(path, { executionProviders: ['cpu'] });
      return async (bytes) => {
        let pixels: { pixel_values: Tensor };
        try {
          const image = await rt.RawImage.fromBlob(new Blob([bytes as Uint8Array<ArrayBuffer>]));
          pixels = (await processor(image)) as { pixel_values: Tensor };
        } catch {
          return null;
        }
        return one(async () => {
          const input = new ort.Tensor('float32', Float32Array.from(pixels.pixel_values.data as ArrayLike<number>), pixels.pixel_values.dims);
          const out = await session.run({ pixel_values: input });
          const probabilities = out['probabilities'];
          return probabilities === undefined ? null : (rows(probabilities)[0] ?? null);
        });
      };
    },
    embedPicture: async (bytes) => {
      let pixels: object;
      try {
        const image = await rt.RawImage.fromBlob(new Blob([bytes as Uint8Array<ArrayBuffer>]));
        pixels = await processor(image);
      } catch {
        return null;
      }
      return one(async () => {
        const { pooler_output } = await visionModel(pixels);
        return rows(pooler_output).map(unit)[0] ?? null;
      });
    },
  };
}
