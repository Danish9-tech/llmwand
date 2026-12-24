import { Capability, ChatCompletionRequest, PromptAnalysis, RoutingStrategy } from './types.js';

function extractText(content: ChatCompletionRequest['messages'][number]['content']): {
  text: string;
  hasImage: boolean;
} {
  if (typeof content === 'string') {
    return { text: content, hasImage: false };
  }
  let text = '';
  let hasImage = false;
  if (Array.isArray(content)) {
    for (const part of content) {
      if (part.type === 'text' && part.text) text += part.text + '\n';
      if (part.type === 'image_url' || part.image_url) hasImage = true;
    }
  }
  return { text, hasImage };
}

/**
 * Zero-token local pre-flight analyzer.
 * Runs in <1ms before any upstream call so bloated 150K+ prompts never hit 8K TPM endpoints.
 */
export function analyzePrompt(
  req: ChatCompletionRequest,
  defaultStrategy: RoutingStrategy = 'balanced'
): PromptAnalysis {
  let totalChars = 0;
  let lastUserText = '';
  let requiresVision = false;

  for (const msg of req.messages || []) {
    const { text, hasImage } = extractText(msg.content);
    totalChars += text.length + 24; // message framing overhead
    if (hasImage) requiresVision = true;
    if (msg.role === 'user') lastUserText = text;
  }

  if (req.tools && Array.isArray(req.tools) && req.tools.length > 0) {
    totalChars += JSON.stringify(req.tools).length;
  }

  // Conservative ~3.5 chars/token estimate for code-heavy prompts
  const estimatedInputTokens = Math.ceil(totalChars / 3.5);
  const requiresTools = Boolean(req.tools && req.tools.length > 0);

  // Determine requested routing strategy from model alias (e.g. auto:smartest)
  let strategy: RoutingStrategy = defaultStrategy;
  const requested = (req.model || 'auto').toLowerCase();
  if (requested === 'auto:smartest') strategy = 'smartest';
  else if (requested === 'auto:fastest') strategy = 'fastest';
  else if (requested === 'auto:reliable') strategy = 'reliable';
  else if (requested === 'auto:keyless') strategy = 'keyless_first';

  // Detect primary capability needed
  const sample = lastUserText.toLowerCase();
  let primaryCapability: Capability = 'chat';

  if (requiresVision) {
    primaryCapability = 'vision';
  } else if (
    requested === 'auto:sql' ||
    /\b(supabase|postgres|postgresql|rls|row level security|sql|migration|trigger|join|select\s+.+\s+from)\b/i.test(
      sample
    )
  ) {
    primaryCapability = 'sql';
  } else if (
    requested === 'auto:coding' ||
    requiresTools ||
    estimatedInputTokens > 4000 ||
    /```|\b(typescript|react|vite|next\.js|flutter|python|refactor|debug|stack trace|function|component|api route|bug)\b/i.test(
      sample
    )
  ) {
    primaryCapability = 'coding';
  } else if (
    requested === 'auto:reasoning' ||
    /\b(architect|prove|step-by-step|analyze deeply|compare trade-offs|root cause|security audit)\b/i.test(
      sample
    )
  ) {
    primaryCapability = 'reasoning';
  }

  return {
    estimatedInputTokens,
    primaryCapability,
    requiresVision,
    requiresTools,
    strategy
  };
}
