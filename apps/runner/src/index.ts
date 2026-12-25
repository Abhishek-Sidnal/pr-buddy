/**
 * What the evaluation (`apps/evaluation`) needs to run the same AI review as the Action. The
 * Action itself starts from `main.ts`. Nothing else may depend on the runner.
 */
export { runAiStep, type AiDependencies, type AiOutcome, type AiStepInput } from "./ai-step.js";
