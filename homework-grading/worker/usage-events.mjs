const count=value=>Number.isInteger(value)&&value>=0?value:null;

// Codex --json may also stream model text. Retain only numeric completion metadata.
export function completedTokenUsage(event){
  if(event?.type!=='turn.completed'||!event.usage||typeof event.usage!=='object')return null;
  const u=event.usage;
  return {inputTokens:count(u.input_tokens),cachedInputTokens:count(u.cached_input_tokens),
    outputTokens:count(u.output_tokens)};
}
