import { evidenceFromEnv, validateEvidence } from "@patrolworks/platform";

const evidence = evidenceFromEnv(process.env);
const errors = validateEvidence(evidence);
if (errors.length > 0) {
  process.stderr.write(`evidence.json is invalid: ${errors.join("; ")}\n`);
  process.exit(1);
}
await Bun.write("evidence.json", `${JSON.stringify(evidence, null, 2)}\n`);
