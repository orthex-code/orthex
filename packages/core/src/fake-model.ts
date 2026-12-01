import { APICallError, type LanguageModel } from "ai";
import { MockLanguageModelV2 } from "ai/test";

/** One part of a scripted model call: text, a tool call, or a provider error. */
export type FakeStep = { text?: string; tool?: { name: string; input: object } } | { error: string; status?: number };

type StreamResult = Awaited<ReturnType<MockLanguageModelV2["doStream"]>>;
type LanguageModelV2StreamPart = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };

/**
 * A scripted model for tests and offline demos. Each outer item is one model call:
 * text parts stream as text deltas, tool parts become tool calls, and an `error`
 * part makes the call throw an `APICallError` with that status.
 */
export function createFakeModel(steps: FakeStep[][]): LanguageModel {
  let call = 0;
  return new MockLanguageModelV2({
    provider: "fake",
    modelId: "fake",
    doStream: async () => {
      const step = steps[call++];
      if (!step) throw new Error(`Fake model has no step ${call}`);
      const parts: LanguageModelV2StreamPart[] = [{ type: "stream-start", warnings: [] }];
      let hasTool = false;
      step.forEach((s, i) => {
        if ("error" in s) {
          throw new APICallError({
            message: s.error,
            url: "fake://model",
            requestBodyValues: {},
            statusCode: s.status,
            isRetryable: false,
          });
        }
        if (s.text !== undefined) {
          const id = `t${i}`;
          parts.push({ type: "text-start", id }, { type: "text-delta", id, delta: s.text }, { type: "text-end", id });
        }
        if (s.tool) {
          hasTool = true;
          parts.push({
            type: "tool-call",
            toolCallId: `call${call}_${i}`,
            toolName: s.tool.name,
            input: JSON.stringify(s.tool.input),
          });
        }
      });
      parts.push({ type: "finish", finishReason: hasTool ? "tool-calls" : "stop", usage });
      return {
        stream: new ReadableStream<LanguageModelV2StreamPart>({
          start(controller) {
            for (const p of parts) controller.enqueue(p);
            controller.close();
          },
        }),
      };
    },
  });
}
