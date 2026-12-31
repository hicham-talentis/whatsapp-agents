import type { Trace } from '../../application/ports';

const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

/** One line under a simulated answer: which AI worked, for how long, or the code alone. */
export function traceLabel(trace: Trace, model: string): string {
  const parts: string[] = [];
  if (trace.speechMs !== undefined) parts.push(`🎙️ Transcription ${seconds(trace.speechMs)}`);
  if (trace.model) {
    parts.push(`🤖 IA ${model.split('/').at(-1)} ${seconds(trace.model.ms)}`);
    if (trace.model.tools.length) parts.push(`outil ${trace.model.tools.join(' → ')}`);
  } else {
    parts.push(trace.modelFailed ? '⚙️ Code seul, IA injoignable' : '⚙️ Code seul, sans IA');
  }
  return parts.join(' · ');
}
