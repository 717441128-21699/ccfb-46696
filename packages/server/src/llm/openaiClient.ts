/** 真实 OpenAI 兼容函数调用接口客户端(POST /chat/completions) */
import { config } from '../config.js';
import type {
  ChatCompletionRequest, ChatCompletionResponse, ChatMessage, FunctionDefinition,
} from './types.js';

export async function openaiChatCompletion(
  messages: ChatMessage[],
  tools: FunctionDefinition[],
): Promise<ChatCompletionResponse> {
  if (!config.llmApiKey) {
    throw new Error('LLM_MODE=openai 但未配置 LLM_API_KEY,无法调用真实模型');
  }
  const body: ChatCompletionRequest = {
    model: config.llmModel,
    messages,
    tools: tools.map((fn) => ({ type: 'function', function: fn })),
    tool_choice: 'auto',
    temperature: 0.2,
  };
  const resp = await fetch(`${config.llmBaseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.llmApiKey}`,
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`模型接口返回 ${resp.status}:${text.slice(0, 300)}`);
  }
  return (await resp.json()) as ChatCompletionResponse;
}
