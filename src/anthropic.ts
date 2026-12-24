export interface AnthropicMessagesRequest {
  model?: string;
  max_tokens?: number;
  temperature?: number;
  system?: string;
  messages: Array<{
    role: 'user' | 'assistant' | 'tool';
    content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
  }>;
  stream?: boolean;
  tools?: unknown[];
  tool_choice?: string | { type: 'auto' | 'any' | 'tool' } | null;
}

export interface AnthropicMessagesResponse {
  id: string;
  type: 'message_start' | 'message_delta' | 'message_stop';
  session?: any;
  content: Array<{
    type: 'text' | 'thinking' | 'tool_use' | 'tool_result';
    text?: string;
    thinking?: any;
    stop_reason?: string;
    delta?: string;
    id?: string;
    name?: string;
    input?: any;
    output?: any;
  }>;
  usage?: {
    input_tokens: number;
    output_tokens: number;
  };
}

export function anthropicToOpenAI(req: AnthropicMessagesRequest): AnthropicMessagesRequest {
  const result: AnthropicMessagesRequest = {
    model: req.model,
    max_tokens: req.max_tokens,
    temperature: req.temperature,
    system: req.system,
    messages: [],
    stream: req.stream,
    tools: req.tools,
    tool_choice: req.tool_choice
  };

  for (const msg of req.messages) {
    const convertedMsg: any = {
      role: msg.role,
      content: []
    };

    if (typeof msg.content === 'string') {
      convertedMsg.content.push({ type: 'text', text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'text') {
          convertedMsg.content.push({ type: 'text', text: block.text || '' });
        } else if (block.type === 'image') {
          convertedMsg.content.push({
            type: 'image',
            image_url: { url: block.image_url?.url || '' }
          });
        }
      }
    }

    result.messages.push(convertedMsg);
  }

  return result;
}

export async function handleAnthropicMessages(
  req: AnthropicMessagesRequest,
  res: import('express').Response,
  bridge: any,
  agentName: string
): Promise<void> {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ type: 'message', content: [{ type: 'text', text: 'Anthropic gateway placeholder' }] }));
}