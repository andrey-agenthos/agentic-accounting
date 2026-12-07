import { Injectable } from '@nestjs/common';
import type { AiAssist, AiLimits, AiRequest, AiResponse } from '../ports';

/** Bound until the Anthropic adapter exists: AI is simply absent, and the deterministic pipeline decides alone. */
@Injectable()
export class DisabledAiAssist implements AiAssist {
  readonly enabled = false;
  readonly model = 'none';
  async suggest(): Promise<AiResponse> { throw new Error('AI is disabled'); }
}

/** Programmable adapter for tests and demos: answers with what the test registered, or fails on demand. */
@Injectable()
export class FakeAiAssist implements AiAssist {
  enabled = true;
  readonly model = 'fake-model';
  limits: AiLimits | undefined;
  readonly requests: AiRequest[] = [];
  private respond: (request: AiRequest) => unknown = () => [];
  private failure: Error | undefined;
  answers(fn: (request: AiRequest) => unknown): void { this.respond = fn; this.failure = undefined; }
  fail(error: Error = new Error('provider down')): void { this.failure = error; }
  reset(): void { this.respond = () => []; this.failure = undefined; this.limits = undefined; this.requests.length = 0; }
  async suggest(request: AiRequest): Promise<AiResponse> {
    this.requests.push(request);
    if (this.failure) throw this.failure;
    return { answers: this.respond(request), tokensIn: 100 * request.lines.length, tokensOut: 20 * request.lines.length, costMicros: 500 * request.lines.length };
  }
}
