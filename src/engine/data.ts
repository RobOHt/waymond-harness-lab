import evalSuiteJson from '../../data/eval-suite.json';
import memoryCorpusJson from '../../data/memory-corpus.json';
import sampleSessionsJson from '../../data/sample-sessions.json';
import type { EvalCaseSpec, MemoryItem, SampleSession } from './types';

export const SAMPLE_SESSIONS: SampleSession[] = sampleSessionsJson as unknown as SampleSession[];
export const MEMORY_CORPUS: MemoryItem[] = memoryCorpusJson as unknown as MemoryItem[];
export const EVAL_SUITE: EvalCaseSpec[] = evalSuiteJson as unknown as EvalCaseSpec[];
