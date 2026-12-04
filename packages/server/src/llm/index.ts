/** LLM 统一入口:按 LM_MODE 在本地 mock 与真实 OpenAI 兼容接口间切换 */
import { config } from '../config.js';
import { mockChatCompletion } from './mockResponder.js';
import { openaiChatCompletion } from './openaiClient.js';
import type { ChatCompletionResponse, ChatMessage, FunctionDefinition } from './types.js';

export async function chatCompletion(
  messages: ChatMessage[],
  tools: FunctionDefinition[],
): Promise<ChatCompletionResponse> {
  if (config.llmMode === 'openai') {
    return openaiChatCompletion(messages, tools);
  }
  // mock 是同步规则程序,包一层微任务保持接口一致
  return Promise.resolve(mockChatCompletion(messages, tools));
}
