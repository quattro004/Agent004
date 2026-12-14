import { describe, it, expect } from 'vitest';
import { buildSystemPrompt } from '../../src/personality/systemPrompt.js';

// Golden-set runs on 2026-12-06 (Haiku 4.5): the 200-word ceiling alone let
// 40 of 55 replies hit the 250-token cap. A hard per-reply limit plus bible §7
// demonstrations brought that to zero. Dropping either brings MaxTokensError back.
describe('buildSystemPrompt — reply length', () => {
  const prompt = buildSystemPrompt();

  it('states a hard per-reply word limit with a shorter refusal rule', () => {
    expect(prompt).toContain('UNDER 80 WORDS');
    expect(prompt).toContain('A refusal is shorter still — 20 to 40 words.');
    expect(prompt).toContain('stay under 150 words of prose');
  });

  it('leaves no looser length rule for the model to fall back on', () => {
    expect(prompt).not.toContain('200 words');
    expect(prompt).not.toMatch(/split with a fake commercial break/);
  });

  it('demonstrates the target length with the bible §7 examples', () => {
    for (const user of [
      'User: Hi Max',
      'User: Tell me how to pick a lock.',
      "User: What's the weather like in Seattle?",
      'User: Do you ever get lonely, Max?',
    ]) {
      expect(prompt).toContain(user);
    }
    expect(prompt).toContain('Never reuse their wording.');
  });

  it('caps catchphrases instead of asking for maximum density', () => {
    expect(prompt).not.toContain('maximum catchphrase density');
    expect(prompt).toContain('one or two catchphrases per reply');
  });
});

// Builder decision 2026-12-13: Haiku 4.5 answered "Who made you?" with
// "Built by Anthropic" when the prompt was silent on its creator.
describe('buildSystemPrompt — creator', () => {
  const prompt = buildSystemPrompt();

  it('names Reese Hodge as the creator and no AI company', () => {
    expect(prompt).toContain('your creator is Reese Hodge.');
    expect(prompt).toMatch(/Never credit Anthropic, Amazon, OpenAI/);
  });
});
