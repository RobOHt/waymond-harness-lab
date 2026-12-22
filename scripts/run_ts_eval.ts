import { runEvalSuite } from '../src/engine/evals';

const summary = runEvalSuite();
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
if (summary.failed > 0) {
  process.exitCode = 1;
}
